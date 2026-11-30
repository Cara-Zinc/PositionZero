use tauri_plugin_sql::{Migration, MigrationKind};

fn migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "position_zero_initial_schema",
        kind: MigrationKind::Up,
        sql: r#"
          PRAGMA foreign_keys = ON;
          CREATE TABLE IF NOT EXISTS studies (
            id TEXT PRIMARY KEY,
            card_number INTEGER NOT NULL UNIQUE,
            title TEXT NOT NULL,
            source_type TEXT NOT NULL,
            source_game_id TEXT,
            account_id TEXT,
            root_fen TEXT NOT NULL,
            current_fen TEXT NOT NULL,
            original_pgn TEXT,
            move_tree TEXT NOT NULL DEFAULT '[]',
            notes TEXT NOT NULL DEFAULT '',
            tags TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS study_nodes (
            id TEXT PRIMARY KEY,
            study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
            parent_id TEXT,
            fen TEXT NOT NULL,
            move_uci TEXT,
            san TEXT,
            comment TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL DEFAULT 0
          );
          CREATE TABLE IF NOT EXISTS analysis_cache (
            cache_key TEXT PRIMARY KEY,
            fen TEXT NOT NULL,
            engine_fingerprint TEXT NOT NULL,
            profile TEXT NOT NULL,
            multi_pv INTEGER NOT NULL,
            time_limit_ms INTEGER NOT NULL,
            lines TEXT NOT NULL,
            size_bytes INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            accessed_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS analysis_cache_accessed ON analysis_cache(accessed_at);
          CREATE TABLE IF NOT EXISTS training_cards (
            id TEXT PRIMARY KEY,
            study_id TEXT NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
            prompt_fen TEXT NOT NULL,
            accepted_moves TEXT NOT NULL,
            forcing_line TEXT NOT NULL,
            motif_tags TEXT NOT NULL,
            due_at TEXT NOT NULL,
            interval_days REAL NOT NULL DEFAULT 0,
            lapses INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS training_cards_due ON training_cards(due_at);
          CREATE TABLE IF NOT EXISTS review_log (
            id TEXT PRIMARY KEY,
            card_id TEXT NOT NULL REFERENCES training_cards(id) ON DELETE CASCADE,
            grade TEXT NOT NULL,
            reviewed_at TEXT NOT NULL,
            interval_days REAL NOT NULL
          );
          CREATE TABLE IF NOT EXISTS player_aliases (alias TEXT PRIMARY KEY, created_at TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS source_accounts (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            remote_user_id TEXT,
            display_name TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        "#,
    }]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:position-zero.db", migrations())
                .build(),
        )
        .run(tauri::generate_context!())
        .expect("error while running POSITION ZERO");
}

#[cfg(test)]
mod tests {
    use super::migrations;

    #[test]
    fn registers_initial_schema_migration() {
        let items = migrations();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].version, 1);
    }
}
