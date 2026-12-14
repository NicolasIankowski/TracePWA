-- Trace — schema alinhado com api.php
-- Banco NOVO: cole tudo na aba SQL do phpMyAdmin.
-- Banco JÁ EXISTENTE: rode só o bloco "MIGRAÇÃO" no final.

CREATE TABLE IF NOT EXISTS users (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    photo_url MEDIUMTEXT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS anchors (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,   -- AUTO_INCREMENT é obrigatório!
    name VARCHAR(255) NOT NULL,
    lat DECIMAL(10, 8) NOT NULL,
    lng DECIMAL(11, 8) NOT NULL,
    radius INT DEFAULT 100,
    sound VARCHAR(50) DEFAULT 'beep',
    trigger_mode VARCHAR(10) DEFAULT 'exit',
    address TEXT,
    color VARCHAR(10) DEFAULT '#4ade80',
    checklist LONGTEXT NULL,                          -- JSON (inclui ícones em base64)
    user_id BIGINT NULL,
    schedule_mode VARCHAR(10) NOT NULL DEFAULT 'always',   -- always | once | weekly
    schedule_date DATE NULL,
    recur_days VARCHAR(20) NULL,                      -- 0=dom ... 6=sáb, ex: '1,2,3,4,5'
    valid_from DATE NULL,
    valid_until DATE NULL,
    time_start TIME NULL,
    time_end TIME NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS anchor_states (
    anchor_id BIGINT NOT NULL PRIMARY KEY,
    was_inside TINYINT(1) DEFAULT 0,
    updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    type VARCHAR(20) NOT NULL,
    anchor_id BIGINT,
    anchor_name VARCHAR(255),
    lat DECIMAL(10, 8),
    lng DECIMAL(11, 8),
    distance INT,
    utc TINYINT(1) NOT NULL DEFAULT 1,
    `timestamp` DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS settings (
    id INT PRIMARY KEY DEFAULT 1,
    notify TINYINT(1) DEFAULT 1,
    sound TINYINT(1) DEFAULT 1,
    default_radius INT DEFAULT 100,
    map_type VARCHAR(20) DEFAULT 'satellite'
);

INSERT INTO settings (id, notify, sound, default_radius, map_type)
VALUES (1, 1, 1, 100, 'satellite')
ON DUPLICATE KEY UPDATE id=id;

-- Para o banco existente use o arquivo migracao.sql
