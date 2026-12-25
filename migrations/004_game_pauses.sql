-- D38: breaks taken during a game, so that meals do not count as playing time.
-- At most one row per game has resumed_at NULL: the break going on now.
CREATE TABLE game_pauses (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  game_id    INT UNSIGNED NOT NULL,
  paused_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resumed_at DATETIME     NULL,
  note       VARCHAR(255) NULL,
  KEY idx_game_pauses_game (game_id, paused_at),
  CONSTRAINT fk_game_pauses_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
) ENGINE=InnoDB;
