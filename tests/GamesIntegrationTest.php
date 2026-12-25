<?php

declare(strict_types=1);

namespace Tests;

use App\Domain\DomainException;
use App\Domain\GameState;
use App\Repo\Db;
use App\Repo\GameRepo;
use App\Repo\PlayerRepo;
use App\Repo\StatsRepo;
use App\Service\ConflictException;
use App\Service\GameService;
use PDO;
use PHPUnit\Framework\TestCase;

/**
 * Wires Domain\Scoring / Domain\GameState to the database through
 * GameService — docs-initial-build/PLAN.md Phase 5's integration test. Plays a scripted
 * 16+ hand game end to end at N=4, N=3, and N=2 (the N=2 run at a
 * non-default seat pair, East+South, so a hardcoded 4-chair assumption
 * cannot pass — see the owner's worked example in
 * docs-initial-build/02-scoring-engine.md § two players at East and South).
 *
 * Each scenario asserts: final totals sum to zero after every hand, the
 * game auto-completes at exactly 4N hands, a second game cannot be started
 * while one is in progress (409/ConflictException), undo reopens a
 * completed game exactly one hand shorter, and bin/verify.php finds no
 * drift between the stored hand state and a from-scratch replay of the
 * game this test just played.
 *
 * Requires a reachable local database (config/config.php, the same one
 * `bun run serve:api` uses) — skips itself if that database is unreachable.
 */
final class GamesIntegrationTest extends TestCase
{
    private static PDO $pdo;
    private static GameService $service;
    private static GameRepo $games;
    private static PlayerRepo $players;

    public static function setUpBeforeClass(): void
    {
        $config = require __DIR__ . '/../config/config.php';

        try {
            self::$pdo = Db::connect($config);
            self::$pdo->query('SELECT 1');
        } catch (\Throwable $e) {
            self::markTestSkipped('No local database reachable: ' . $e->getMessage());
        }

        self::$service = new GameService(self::$pdo);
        self::$games = new GameRepo(self::$pdo);
        self::$players = new PlayerRepo(self::$pdo);
    }

    protected function setUp(): void
    {
        // A stray in_progress game left over from an interrupted run would
        // 409 every test in this class — clear it defensively.
        $currentId = self::$games->findCurrentId();
        if ($currentId !== null) {
            self::$games->hardDelete($currentId);
        }
    }

    public function testFourPlayerGame(): void
    {
        $this->playScriptedGame(4, [0, 1, 2, 3]);
    }

    public function testThreePlayerGame(): void
    {
        $this->playScriptedGame(3, [0, 1, 2]);
    }

    public function testTwoPlayerGameAtEastSouthNonDefaultSeatPair(): void
    {
        // The default 2-player fill is East+West (04-frontend.md); East+South
        // is the owner's worked example where the wind jumps East -> North
        // because both empty chairs sit on the same side. A test that only
        // ever exercised East+West could pass with a hardcoded "4" hiding
        // inside the wind arithmetic — this seat pair is the one that can't.
        $this->playScriptedGame(2, [0, 1]);
    }

    /** @param int[] $occupiedChairs */
    private function playScriptedGame(int $n, array $occupiedChairs): void
    {
        $rulesetId = $this->findHongKongStandardRulesetId();
        $playerIds = $this->makePlayers($n);

        $seats = [];
        foreach ($occupiedChairs as $i => $chair) {
            $seats[] = ['wind' => $chair, 'player_id' => $playerIds[$i]];
        }

        $created = self::$service->createGame([
            'ruleset_id' => $rulesetId,
            'name' => "Integration test N={$n}",
            'player_count' => $n,
            'min_faan' => 0,
            'max_faan' => 13,
            'seats' => $seats,
        ], null);

        $gameId = $created['game']['id'];
        $this->assertSame('in_progress', $created['game']['status']);
        $this->assertCount($n, $created['seats']);
        // Real UTC, whatever zone the database runs in (D33).
        $this->assertEqualsWithDelta(time(), strtotime($created['game']['started_at']), 60);

        try {
            // Rule 14: a second game cannot start while this one is in progress.
            try {
                self::$service->createGame([
                    'ruleset_id' => $rulesetId,
                    'player_count' => $n,
                    'seats' => $seats,
                ], null);
                $this->fail('expected ConflictException — a game is already in progress');
            } catch (ConflictException) {
                // expected — this is the 409 the real API returns
            }

            $minHands = 4 * $n;
            $handNumber = 0;
            $result = $created;

            // Always a non-dealer win, so the deal rotates every hand — the
            // same construction GameStateTest's buildRotationHands() uses to
            // walk S6/S7/S10/S11/S13/S14, but through the real database now.
            while (!$result['state']['is_complete']) {
                $dealerChair = $result['state']['dealer_wind_index'];
                $winnerChair = GameState::nextDealer($dealerChair, $occupiedChairs);
                $discarderChair = GameState::nextDealer($winnerChair, $occupiedChairs);

                $result = self::$service->recordHand($gameId, [
                    'outcome' => 'win',
                    'winner_player_id' => $this->playerAtChair($seats, $winnerChair),
                    'faan' => 3,
                    'win_type' => 'discard',
                    'discarder_player_id' => $this->playerAtChair($seats, $discarderChair),
                ], null);

                $handNumber++;
                $this->assertSame(
                    0,
                    array_sum(array_column($result['seats'], 'total')),
                    "hand {$handNumber}: seat totals do not sum to zero"
                );
                $this->assertLessThanOrEqual($minHands, $handNumber, 'game did not complete at exactly 4N hands');
            }

            $this->assertSame($minHands, $handNumber, 'a fresh, always-rotating game should complete at exactly 4N hands (I3)');
            $this->assertSame('completed', $result['game']['status']);
            $this->assertCount($minHands, $result['hands']);

            $this->assertVerifyReportsNoDrift();

            // Undo the completing hand: reopens the game, exactly one hand shorter.
            $undone = self::$service->undoLastHand($gameId);
            $this->assertSame('in_progress', $undone['game']['status']);
            $this->assertFalse($undone['state']['is_complete']);
            $this->assertSame($handNumber, $undone['state']['next_hand_number']);

            // The list summary counts hands won: every chair won one hand per
            // round, less the hand just undone.
            $summaries = array_column(self::$service->listSummaries(['status' => 'in_progress']), null, 'id');
            $handsWon = array_column($summaries[$gameId]['seats'], 'hands_won');
            $this->assertCount($n, $handsWon);
            $this->assertSame($minHands - 1, array_sum($handsWon));
            $this->assertSame(4, max($handsWon));
            $this->assertSame(3, min($handsWon));

            // A date-only from/to range covers that whole day ("Last session").
            $day = substr($undone['game']['started_at'], 0, 10);
            $sameDay = ['from' => $day, 'to' => $day, 'player_count' => $n];
            $this->assertContains($gameId, self::$games->listIds($sameDay));
            $statsPlayerIds = array_column(array_column((new StatsRepo(self::$pdo))->leaderboard($sameDay), 'player'), 'id');
            $this->assertContains($playerIds[0], $statsPlayerIds);
            $this->assertCount($minHands - 1, $undone['hands']);

            // Replay the same hand to re-complete it — proves undo and a
            // fresh replay of the remaining hands agree with each other.
            $dealerChair = $undone['state']['dealer_wind_index'];
            $winnerChair = GameState::nextDealer($dealerChair, $occupiedChairs);
            $discarderChair = GameState::nextDealer($winnerChair, $occupiedChairs);

            $redone = self::$service->recordHand($gameId, [
                'outcome' => 'win',
                'winner_player_id' => $this->playerAtChair($seats, $winnerChair),
                'faan' => 3,
                'win_type' => 'discard',
                'discarder_player_id' => $this->playerAtChair($seats, $discarderChair),
            ], null);
            $this->assertTrue($redone['state']['is_complete']);
            $this->assertSame('completed', $redone['game']['status']);
            $this->assertSame(
                0,
                array_sum(array_column($redone['seats'], 'total')),
                'seat totals do not sum to zero after redoing the completing hand'
            );

            $this->assertVerifyReportsNoDrift();
        } finally {
            self::$games->hardDelete($gameId);
            foreach ($playerIds as $playerId) {
                self::$players->softDelete($playerId);
            }
        }
    }

    public function testEditHandReplaysLaterHandsAndIsRefusedOnceOver(): void
    {
        $playerIds = $this->makePlayers(2);
        [$east, $south] = $playerIds;
        $created = self::$service->createGame([
            'ruleset_id' => $this->findHongKongStandardRulesetId(),
            'player_count' => 2,
            'min_faan' => 0,
            'max_faan' => 13,
            'seats' => [['wind' => 0, 'player_id' => $east], ['wind' => 1, 'player_id' => $south]],
        ], null);
        $gameId = $created['game']['id'];
        $win = static fn (int $winner, int $faan = 3): array => [
            'outcome' => 'win', 'winner_player_id' => $winner, 'faan' => $faan, 'win_type' => 'self_pick',
        ];

        try {
            self::$service->recordHand($gameId, $win($south), null);          // deal passes to South
            self::$service->recordHand($gameId, ['outcome' => 'draw'], null); // South deals again
            $before = self::$service->recordHand($gameId, $win($east), null); // South round, East deals
            $this->assertSame(1, $before['state']['round_wind']);
            $first = $before['hands'][2];

            // Hand 1 was really a dealer win: the deal never passed.
            $after = self::$service->editHand($gameId, $first['id'], $win($east, 5));
            $this->assertSame([3, 2, 1], array_column($after['hands'], 'hand_number'));
            $this->assertSame([0, 0, 0], array_column($after['hands'], 'dealer_wind_index'));
            $this->assertSame([0, 0, 0], array_column($after['hands'], 'round_wind'));
            $this->assertSame(0, $after['state']['dealer_wind_index']);
            $edited = $after['hands'][2];
            $this->assertSame($first['id'], $edited['id']);
            $this->assertSame($first['created_at'], $edited['created_at']);
            $this->assertSame(5, $edited['faan']);
            $this->assertGreaterThan(0, $after['seats'][0]['total']);
            $this->assertSame(0, array_sum(array_column($after['seats'], 'total')));
            $this->assertVerifyReportsNoDrift();

            // Changing the outcome clears the columns the new one does not use.
            $after = self::$service->editHand($gameId, $first['id'], ['outcome' => 'penalty', 'offender_player_id' => $south, 'penalty_per_player' => 7]);
            $this->assertNull($after['hands'][2]['winner_player_id']);
            $this->assertSame(7, ((array) $after['hands'][2]['scores'])[$east]);
            $after = self::$service->editHand($gameId, $first['id'], ['outcome' => 'draw']);
            $this->assertNull($after['hands'][2]['penalty_per_player']);
            $this->assertVerifyReportsNoDrift();

            // A hand that is not in this game is not found.
            $this->assertNull(self::$service->editHand($gameId, 0, ['outcome' => 'draw']));

            // Three hands so far, all with East dealing. Pass the deal seven
            // times: one short of the eight that finish the game.
            $result = $after;
            for ($i = 0; $i < 7; $i++) {
                $result = self::$service->recordHand($gameId, $win($result['state']['dealer_wind_index'] === 0 ? $south : $east), null);
            }
            $this->assertSame('in_progress', $result['game']['status']);

            // One more pass early on, with a hand after the finish, is refused
            // and leaves nothing half-written.
            $dealer = $result['state']['dealer_wind_index'] === 0 ? $east : $south;
            $result = self::$service->recordHand($gameId, $win($dealer), null);
            try {
                self::$service->editHand($gameId, $first['id'], $win($south));
                $this->fail('expected DomainException — the game would finish before its last hand');
            } catch (DomainException) {
                $this->assertEquals($result, self::$service->assemblePayload($gameId));
            }

            // Making the last hand itself the final pass completes the game...
            $other = $dealer === $east ? $south : $east;
            $done = self::$service->editHand($gameId, $result['hands'][0]['id'], $win($other));
            $this->assertSame('completed', $done['game']['status']);
            $this->assertNotNull($done['game']['ended_at']);
            $this->assertVerifyReportsNoDrift();

            // ...where it can still be corrected: a new faan leaves the game
            // over, a draw reopens it, and putting it back completes it again.
            $lastId = $result['hands'][0]['id'];
            $still = self::$service->editHand($gameId, $lastId, $win($other, 4));
            $this->assertSame('completed', $still['game']['status']);
            $this->assertSame($done['game']['ended_at'], $still['game']['ended_at']);
            $reopened = self::$service->editHand($gameId, $lastId, ['outcome' => 'draw']);
            $this->assertSame('in_progress', $reopened['game']['status']);
            $this->assertNull($reopened['game']['ended_at']);
            $this->assertVerifyReportsNoDrift();
            $this->assertSame('completed', self::$service->editHand($gameId, $lastId, $win($other))['game']['status']);

            // No other hand of a finished game can be edited.
            $this->expectException(ConflictException::class);
            self::$service->editHand($gameId, $first['id'], ['outcome' => 'draw']);
        } finally {
            self::$games->hardDelete($gameId);
            foreach ($playerIds as $playerId) {
                self::$players->softDelete($playerId);
            }
        }
    }

    public function testPausesBlockPlayAndComeOffTheClock(): void
    {
        $playerIds = $this->makePlayers(2);
        $created = self::$service->createGame([
            'ruleset_id' => $this->findHongKongStandardRulesetId(),
            'player_count' => 2,
            'seats' => [['wind' => 0, 'player_id' => $playerIds[0]], ['wind' => 2, 'player_id' => $playerIds[1]]],
        ], null);
        $gameId = $created['game']['id'];
        $this->assertSame([], $created['pauses']);
        $conflicts = function (callable $call): void {
            try {
                $call();
            } catch (ConflictException) {
                $this->addToAssertionCount(1);
                return;
            }
            $this->fail('expected ConflictException');
        };

        try {
            $hand = self::$service->recordHand($gameId, ['outcome' => 'draw'], null)['hands'][0];
            $conflicts(fn () => self::$service->resumeGame($gameId, ''));

            $paused = self::$service->pauseGame($gameId);
            $this->assertNull($paused['pauses'][0]['resumed_at']);
            $this->assertEqualsWithDelta(time(), strtotime($paused['pauses'][0]['paused_at']), 60); // real UTC (D33)
            $conflicts(fn () => self::$service->pauseGame($gameId));
            $conflicts(fn () => self::$service->recordHand($gameId, ['outcome' => 'draw'], null));
            $conflicts(fn () => self::$service->editHand($gameId, $hand['id'], ['outcome' => 'draw']));
            $conflicts(fn () => self::$service->undoLastHand($gameId));

            // Pretend it started 30 minutes ago.
            $backdate = self::$pdo->prepare('UPDATE game_pauses SET paused_at = paused_at - INTERVAL 30 MINUTE WHERE game_id = ? AND resumed_at IS NULL');
            $backdate->execute([$gameId]);
            $resumed = self::$service->resumeGame($gameId, '  Dinner ');
            $this->assertSame('Dinner', $resumed['pauses'][0]['note']);
            $this->assertNotNull($resumed['pauses'][0]['resumed_at']);
            $summary = array_column(self::$service->listSummaries([]), null, 'id')[$gameId];
            $this->assertEqualsWithDelta(1800, $summary['paused_seconds'], 5);
            $this->assertCount(2, self::$service->recordHand($gameId, ['outcome' => 'draw'], null)['hands']);

            // Cancelling leaves no trace.
            self::$service->pauseGame($gameId);
            $this->assertCount(1, self::$service->cancelPause($gameId)['pauses']);
            $conflicts(fn () => self::$service->cancelPause($gameId));

            // Ending during a break drops it and ends the game when it began.
            self::$service->pauseGame($gameId);
            $backdate->execute([$gameId]);
            $pausedAt = self::$service->assemblePayload($gameId)['pauses'][1]['paused_at'];
            $ended = self::$service->endGame($gameId, 'abandoned');
            $this->assertSame($pausedAt, $ended['game']['ended_at']);
            $this->assertCount(1, $ended['pauses']);
            $this->assertVerifyReportsNoDrift();
            $conflicts(fn () => self::$service->pauseGame($gameId));
        } finally {
            self::$games->hardDelete($gameId);
            foreach ($playerIds as $playerId) {
                self::$players->softDelete($playerId);
            }
        }
    }

    /** Runs the actual bin/verify.php as a subprocess against the live database. */
    private function assertVerifyReportsNoDrift(): void
    {
        exec('php ' . escapeshellarg(__DIR__ . '/../bin/verify.php') . ' 2>&1', $output, $exitCode);
        $this->assertSame(0, $exitCode, "bin/verify.php reported a problem:\n" . implode("\n", $output));
    }

    /** @param list<array{wind:int, player_id:int}> $seats */
    private function playerAtChair(array $seats, int $chair): int
    {
        foreach ($seats as $seat) {
            if ($seat['wind'] === $chair) {
                return $seat['player_id'];
            }
        }

        throw new \RuntimeException("no seat at chair {$chair}");
    }

    /** @return list<int> */
    private function makePlayers(int $n): array
    {
        $ids = [];
        for ($i = 0; $i < $n; $i++) {
            $name = 'IT-' . $n . 'p-' . $i . '-' . bin2hex(random_bytes(4));
            $ids[] = self::$players->create($name, null)['id'];
        }

        return $ids;
    }

    private function findHongKongStandardRulesetId(): int
    {
        $id = self::$pdo->query("SELECT id FROM rulesets WHERE name = 'Hong Kong Standard'")->fetchColumn();
        if ($id === false) {
            $this->markTestSkipped("Seed ruleset 'Hong Kong Standard' not found — run php bin/seed.php first.");
        }

        return (int) $id;
    }
}
