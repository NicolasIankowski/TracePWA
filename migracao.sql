-- Trace — MIGRAÇÃO para o banco MySQL (phpMyAdmin > SQL)
-- Rode UMA vez, tudo de uma só vez.

-- 1) Causa de "não cria âncora": faltava a coluna do checklist
ALTER TABLE anchors ADD COLUMN checklist LONGTEXT NULL;

-- 2) anchor_states.anchor_id era INT (estoura com ids grandes como 1786022507681)
DELETE FROM anchor_states;
ALTER TABLE anchor_states MODIFY anchor_id BIGINT NOT NULL;

-- 3) foto de perfil (usada em /api/users/{id})
ALTER TABLE users ADD COLUMN photo_url MEDIUMTEXT NULL;

-- 4) (opcional) remove a âncora de teste antiga
DELETE FROM anchors WHERE id = 1786022507680;

-- ============================================================
-- MULTI-USUÁRIO (rodar UMA vez) — cada conta passa a ter seus próprios dados
-- Troque 4 pelo id da conta que já é dona das âncoras atuais (no seu banco: admin = 4)
-- ============================================================
ALTER TABLE anchors ADD COLUMN user_id BIGINT NULL, ADD INDEX idx_anchors_user (user_id);
ALTER TABLE history ADD COLUMN user_id BIGINT NULL, ADD INDEX idx_history_user (user_id);
UPDATE anchors SET user_id = 4 WHERE user_id IS NULL;
UPDATE history SET user_id = 4 WHERE user_id IS NULL;

-- settings: uma linha por usuário
ALTER TABLE settings ADD COLUMN user_id BIGINT NULL;
UPDATE settings SET user_id = 4 WHERE id = 1;
ALTER TABLE settings MODIFY id INT NOT NULL AUTO_INCREMENT;
ALTER TABLE settings ADD UNIQUE KEY uniq_settings_user (user_id);

-- sessões de login (token enviado pelo app em cada requisição)
CREATE TABLE IF NOT EXISTS sessions (
    token_hash CHAR(64) NOT NULL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_sessions_user (user_id)
);

-- ============================================================
-- AGENDAMENTO / RECORRÊNCIA (o api.php já cria isso sozinho; este bloco é só referência)
-- ============================================================
ALTER TABLE anchors ADD COLUMN schedule_mode VARCHAR(10) NOT NULL DEFAULT 'always';
ALTER TABLE anchors ADD COLUMN schedule_date DATE NULL;
ALTER TABLE anchors ADD COLUMN recur_days VARCHAR(20) NULL;
ALTER TABLE anchors ADD COLUMN valid_from DATE NULL;
ALTER TABLE anchors ADD COLUMN valid_until DATE NULL;
ALTER TABLE anchors ADD COLUMN time_start TIME NULL;
ALTER TABLE anchors ADD COLUMN time_end TIME NULL;

-- Horário em UTC (o app converte para Brasília). Registros antigos ficam com utc=0 e são corrigidos na leitura.
ALTER TABLE history ADD COLUMN utc TINYINT(1) NOT NULL DEFAULT 0;
