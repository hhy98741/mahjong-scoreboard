<?php

declare(strict_types=1);

namespace App\Repo;

use PDO;

/** Pure data access for `game_pauses`, the breaks taken during a game (D38). */
final class PauseRepo
{
    public function __construct(private readonly PDO $pdo)
    {
    }

    /** @return list<array{id:int, paused_at:string, resumed_at:?string, note:?string}> oldest first, times in UTC */
    public function listForGame(int $gameId): array
    {
        $stmt = $this->pdo->prepare(
            'SELECT id, ' . GameRepo::utcColumn('paused_at') . ', ' . GameRepo::utcColumn('resumed_at') . ', note
             FROM game_pauses WHERE game_id = ? ORDER BY id ASC'
        );
        $stmt->execute([$gameId]);

        return array_map(static fn (array $r): array => [
            'id' => (int) $r['id'],
            'paused_at' => (string) $r['paused_at'],
            'resumed_at' => $r['resumed_at'] !== null ? (string) $r['resumed_at'] : null,
            'note' => $r['note'] !== null ? (string) $r['note'] : null,
        ], $stmt->fetchAll());
    }

    /** Total length of the game's finished breaks. */
    public function pausedSeconds(int $gameId): int
    {
        $stmt = $this->pdo->prepare(
            'SELECT COALESCE(SUM(TIMESTAMPDIFF(SECOND, paused_at, resumed_at)), 0)
             FROM game_pauses WHERE game_id = ? AND resumed_at IS NOT NULL'
        );
        $stmt->execute([$gameId]);

        return (int) $stmt->fetchColumn();
    }

    /** The id of the break going on now, if any. */
    public function openId(int $gameId): ?int
    {
        $stmt = $this->pdo->prepare('SELECT id FROM game_pauses WHERE game_id = ? AND resumed_at IS NULL');
        $stmt->execute([$gameId]);
        $id = $stmt->fetchColumn();

        return $id === false ? null : (int) $id;
    }

    public function start(int $gameId): void
    {
        $this->pdo->prepare('INSERT INTO game_pauses (game_id) VALUES (?)')->execute([$gameId]);
    }

    public function finish(int $id, ?string $note): void
    {
        $this->pdo->prepare('UPDATE game_pauses SET resumed_at = NOW(), note = ? WHERE id = ?')->execute([$note, $id]);
    }

    public function delete(int $id): void
    {
        $this->pdo->prepare('DELETE FROM game_pauses WHERE id = ?')->execute([$id]);
    }
}
