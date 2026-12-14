<?php
// -------------------------------------------------------------------
// HEADERS & CORS
// -------------------------------------------------------------------
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Auth-Token');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

ini_set('display_errors', 0);
error_reporting(0);

// -------------------------------------------------------------------
// DATABASE CONFIG (CHANGE THESE!)
// -------------------------------------------------------------------
// Credenciais em db.config.php (fora do GitHub). Veja db.config.example.php
$__cfg = __DIR__ . '/db.config.php';
if (!is_file($__cfg)) {
    http_response_code(500);
    echo json_encode(["status" => "error", "message" => "db.config.php nao encontrado no servidor."]);
    exit;
}
require $__cfg;
$host = DB_HOST;
$db   = DB_NAME;
$user = DB_USER;
$pass = DB_PASS;

try {
    $pdo = new PDO("mysql:host=$host;dbname=$db;charset=utf8mb4", $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC
    ]);
    // Tudo é gravado em UTC; o app converte para o horário de Brasília na hora de exibir
    // Fuso padrão do servidor (usado só para corrigir registros antigos, gravados antes desta versão)
    $GLOBALS['serverOffsetSec'] = (int) $pdo->query("SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW())")->fetchColumn();
    $pdo->exec("SET time_zone = '+00:00'");
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(["status" => "error", "message" => "Erro na conexao com o banco de dados."]);
    exit;
}

// Qualquer erro vira JSON legível (antes: HTTP 500 em branco, e o app dizia "criada")
set_exception_handler(function ($e) {
    http_response_code(500);
    echo json_encode(["status" => "error", "message" => "Erro no servidor: " . $e->getMessage()], JSON_UNESCAPED_UNICODE);
});

// -------------------------------------------------------------------
// REQUEST PARSING
// -------------------------------------------------------------------
$method = $_SERVER['REQUEST_METHOD'];
$input  = json_decode(file_get_contents('php://input'), true) ?? [];

// Support both clean URLs (/api/xxx) and fallback query strings (api.php?path=/api/xxx)
if (isset($_GET['path'])) {
    $requestUri = $_GET['path'];
}

$path  = parse_url($requestUri, PHP_URL_PATH);
$path  = trim($path, '/');
$parts = explode('/', $path);


// Find the 'api' segment so it works inside subfolders
$apiPos = array_search('api', $parts);
if ($apiPos === false) {
    jsonResponse(["status" => "error", "message" => "Rota da API não encontrada."], 404);
}

$segments = array_slice($parts, $apiPos + 1);
$route    = $segments[0] ?? '';
$id       = $segments[1] ?? null;
$subRoute = $segments[2] ?? null;
$subId    = $segments[3] ?? null;

// -------------------------------------------------------------------
// HELPERS
// -------------------------------------------------------------------
function jsonResponse($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function haversine($lat1, $lon1, $lat2, $lon2) {
    $R = 6371000;
    $dLat = deg2rad($lat2 - $lat1);
    $dLon = deg2rad($lon2 - $lon1);
    $a = sin($dLat / 2) * sin($dLat / 2) +
         cos(deg2rad($lat1)) * cos(deg2rad($lat2)) *
         sin($dLon / 2) * sin($dLon / 2);
    $c = 2 * atan2(sqrt($a), sqrt(1 - $a));
    return $R * $c;
}

// Token de sessão: enviado no header X-Auth-Token (fallback: Authorization: Bearer)
function getAuthToken() {
    $t = $_SERVER['HTTP_X_AUTH_TOKEN'] ?? '';
    if (!$t) {
        $h = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
        if (stripos($h, 'Bearer ') === 0) $t = substr($h, 7);
    }
    return trim($t);
}

// Retorna o id do usuário logado ou responde 401
function requireUser($pdo) {
    $token = getAuthToken();
    if ($token === '') {
        jsonResponse(["status" => "error", "message" => "Não autenticado."], 401);
    }
    $stmt = $pdo->prepare("SELECT user_id FROM sessions WHERE token_hash = ?");
    $stmt->execute([hash('sha256', $token)]);
    $row = $stmt->fetch();
    if (!$row) {
        jsonResponse(["status" => "error", "message" => "Sessão inválida. Faça login novamente."], 401);
    }
    ensureScheduleColumns($pdo);
    return (int) $row['user_id'];
}

// Migração automática e idempotente: cria/ajusta o que faltar no banco (roda no login)
function ensureSchema($pdo) {
    $hasCol = function ($table, $col) use ($pdo) {
        $st = $pdo->prepare("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?");
        $st->execute([$table, $col]);
        return (int) $st->fetchColumn() > 0;
    };
    $run = function ($sql) use ($pdo) { try { $pdo->exec($sql); } catch (\Throwable $e) {} };

    $run("CREATE TABLE IF NOT EXISTS sessions (
        token_hash CHAR(64) NOT NULL PRIMARY KEY,
        user_id BIGINT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_sessions_user (user_id)
    )");
    $run("CREATE TABLE IF NOT EXISTS anchor_states (
        anchor_id BIGINT NOT NULL PRIMARY KEY,
        was_inside TINYINT(1) DEFAULT 0,
        updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )");
    if (!$hasCol('anchors', 'checklist'))  $run("ALTER TABLE anchors ADD COLUMN checklist LONGTEXT NULL");
    if (!$hasCol('anchors', 'user_id'))    $run("ALTER TABLE anchors ADD COLUMN user_id BIGINT NULL, ADD INDEX idx_anchors_user (user_id)");
    if (!$hasCol('history', 'user_id'))    $run("ALTER TABLE history ADD COLUMN user_id BIGINT NULL, ADD INDEX idx_history_user (user_id)");
    if (!$hasCol('users', 'photo_url'))    $run("ALTER TABLE users ADD COLUMN photo_url MEDIUMTEXT NULL");
    if (!$hasCol('settings', 'user_id')) {
        $run("ALTER TABLE settings ADD COLUMN user_id BIGINT NULL");
        $run("ALTER TABLE settings MODIFY id INT NOT NULL AUTO_INCREMENT");
        $run("ALTER TABLE settings ADD UNIQUE KEY uniq_settings_user (user_id)");
    }
    $run("ALTER TABLE anchor_states MODIFY anchor_id BIGINT NOT NULL");

    // Dados antigos (sem dono) ficam com a primeira conta criada
    $first = $pdo->query("SELECT MIN(id) FROM users")->fetchColumn();
    if ($first) {
        foreach (['anchors', 'history', 'settings'] as $t) {
            $st = $pdo->prepare("UPDATE $t SET user_id = ? WHERE user_id IS NULL");
            try { $st->execute([$first]); } catch (\Throwable $e) {}
        }
    }
}

// -------------------------------------------------------------------
// AGENDAMENTO / RECORRÊNCIA (sempre no horário de Brasília)
// -------------------------------------------------------------------
function ensureScheduleColumns($pdo) {
    static $done = false;
    if ($done) return;
    $done = true;
    $st = $pdo->query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND ((TABLE_NAME = 'anchors' AND COLUMN_NAME = 'schedule_mode') OR (TABLE_NAME = 'history' AND COLUMN_NAME = 'utc'))");
    if ((int) $st->fetchColumn() >= 2) return;
    // history.utc = 1: horário gravado em UTC (novo). 0: gravado no fuso do servidor (antigo)
    try { $pdo->exec("ALTER TABLE history ADD COLUMN utc TINYINT(1) NOT NULL DEFAULT 0"); } catch (\Throwable $e) {}
    foreach ([
        "ALTER TABLE anchors ADD COLUMN schedule_mode VARCHAR(10) NOT NULL DEFAULT 'always'",
        "ALTER TABLE anchors ADD COLUMN schedule_date DATE NULL",
        "ALTER TABLE anchors ADD COLUMN recur_days VARCHAR(20) NULL",
        "ALTER TABLE anchors ADD COLUMN valid_from DATE NULL",
        "ALTER TABLE anchors ADD COLUMN valid_until DATE NULL",
        "ALTER TABLE anchors ADD COLUMN time_start TIME NULL",
        "ALTER TABLE anchors ADD COLUMN time_end TIME NULL"
    ] as $sql) { try { $pdo->exec($sql); } catch (\Throwable $e) {} }
}

function nowBrasilia() {
    return new DateTimeImmutable('now', new DateTimeZone('America/Sao_Paulo'));
}

function parseDays($csv) {
    $out = [];
    foreach (explode(',', (string) $csv) as $d) {
        if ($d === '' || !ctype_digit($d)) continue;
        $n = (int) $d;
        if ($n >= 0 && $n <= 6) $out[] = $n;
    }
    return array_values(array_unique($out));
}

// O alarme vale agora? (data única, dias da semana, período de validade e janela de horário)
function isAnchorActive(array $a, DateTimeImmutable $now) {
    $today = $now->format('Y-m-d');
    $dow   = (int) $now->format('w');       // 0 = domingo
    $time  = $now->format('H:i:s');
    $mode  = $a['schedule_mode'] ?? 'always';

    if ($mode === 'once') {
        if (($a['schedule_date'] ?? null) !== $today) return false;
    } elseif ($mode === 'weekly') {
        if (!in_array($dow, parseDays($a['recur_days'] ?? ''), true)) return false;
        if (!empty($a['valid_from'])  && $today < $a['valid_from'])  return false;
        if (!empty($a['valid_until']) && $today > $a['valid_until']) return false;
    }

    $ts = $a['time_start'] ?? null;
    $te = $a['time_end'] ?? null;
    if ($ts && $te) {
        if ($ts <= $te) { if ($time < $ts || $time > $te) return false; }
        else            { if ($time < $ts && $time > $te) return false; }   // janela que cruza a meia-noite
    } elseif ($ts) { if ($time < $ts) return false; }
    elseif ($te)   { if ($time > $te) return false; }

    return true;
}

// Valida o bloco de agendamento vindo do app; devolve [coluna => valor]
function parseSchedule($input) {
    $mode = $input['scheduleMode'] ?? 'always';
    if (!in_array($mode, ['always', 'once', 'weekly'], true)) $mode = 'always';
    $date = fn($v) => (is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v)) ? $v : null;
    $time = fn($v) => (is_string($v) && preg_match('/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/', $v)) ? (strlen($v) === 5 ? $v . ':00' : $v) : null;

    $row = [
        'schedule_mode' => $mode, 'schedule_date' => null, 'recur_days' => null,
        'valid_from' => null, 'valid_until' => null,
        'time_start' => $time($input['timeStart'] ?? null), 'time_end' => $time($input['timeEnd'] ?? null)
    ];
    if ($mode === 'once') {
        $row['schedule_date'] = $date($input['scheduleDate'] ?? null);
        if (!$row['schedule_date']) jsonResponse(["status" => "error", "message" => "Escolha a data do alarme."], 400);
    } elseif ($mode === 'weekly') {
        $days = parseDays(implode(',', (array) ($input['recurDays'] ?? [])));
        if (!$days) jsonResponse(["status" => "error", "message" => "Escolha ao menos um dia da semana."], 400);
        sort($days);
        $row['recur_days']  = implode(',', $days);
        $row['valid_from']  = $date($input['validFrom'] ?? null);
        $row['valid_until'] = $date($input['validUntil'] ?? null);
        if ($row['valid_from'] && $row['valid_until'] && $row['valid_until'] < $row['valid_from']) {
            jsonResponse(["status" => "error", "message" => "A data final é anterior à inicial."], 400);
        }
    }
    return $row;
}

function normalizeChecklist($checklist) {
    if (!is_array($checklist)) return [];
    $checklist = array_values(array_filter($checklist, 'is_array'));
    $used = [];
    $max = 0;
    foreach ($checklist as $item) {
        if (isset($item['id']) && is_numeric($item['id'])) $max = max($max, (int) $item['id']);
    }
    foreach ($checklist as &$item) {
        // id ausente ou repetido: gera um novo, sem colidir com os existentes
        if (!isset($item['id']) || !is_numeric($item['id']) || isset($used[(int) $item['id']])) {
            $item['id'] = ++$max;
        }
        $item['id'] = (int) $item['id'];
        $used[$item['id']] = true;
        $item['completed'] = !empty($item['completed']);
        if (!isset($item['text'])) $item['text'] = '';
        if (empty($item['iconUrl'])) unset($item['iconUrl']);
    }
    unset($item);
    return $checklist;
}

// -------------------------------------------------------------------
// ROUTER
// -------------------------------------------------------------------
switch ($route) {
    case 'auth':
        handleAuth($pdo, $method, $id, $input);
        break;
    case 'anchors':
        handleAnchors($pdo, requireUser($pdo), $method, $id, $subRoute, $subId, $input);
        break;
    case 'check':
        handleCheck($pdo, requireUser($pdo), $method, $input);
        break;
    case 'history':
        handleHistory($pdo, requireUser($pdo), $method, $input);
        break;
    case 'settings':
        handleSettings($pdo, requireUser($pdo), $method, $input);
        break;
    case 'user':
    case 'users':
        handleUser($pdo, requireUser($pdo), $method, $id, $input);
        break;
    default:
        jsonResponse(["status" => "error", "message" => "Rota '$route' não encontrada."], 404);
}

// -------------------------------------------------------------------
// AUTH
// -------------------------------------------------------------------
function handleAuth($pdo, $method, $subRoute, $input) {

    if (/*$method === 'POST' && */$subRoute === 'register') {
        $name = trim($input['name'] ?? '');
        $email = strtolower(trim($input['email'] ?? ''));
        $password = $input['password'] ?? '';

        if (!$name || !$email || !$password) {
            jsonResponse([
                "success" => false,
                "error" => "Preencha todos os campos!"
            ], 400);
        }

        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            jsonResponse([
                "success" => false,
                "error" => "E-mail inválido."
            ], 400);
        }

        if (strlen($password) < 6) {
            jsonResponse([
                "success" => false,
                "error" => "A senha precisa ter pelo menos 6 caracteres."
            ], 400);
        }

        $stmt = $pdo->prepare("SELECT id FROM users WHERE email = ?");
        $stmt->execute([$email]);

        if ($stmt->fetch()) {
            jsonResponse([
                "success" => false,
                "error" => "E-mail já cadastrado."
            ], 409);
        }

        $hash = password_hash($password, PASSWORD_DEFAULT);

        $stmt = $pdo->prepare(
            "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)"
        );

        $stmt->execute([$name, $email, $hash]);

        jsonResponse([
            "success" => true,
            "userId" => $pdo->lastInsertId()
        ], 201);
    }

    if ($method === 'POST' && $subRoute === 'login') {

        $email = strtolower(trim($input['email'] ?? ''));
        $password = $input['password'] ?? '';

        $stmt = $pdo->prepare(
            "SELECT id, name, email, password_hash FROM users WHERE email = ?"
        );

        $stmt->execute([$email]);
        $user = $stmt->fetch();

        if (!$user || !password_verify($password, $user['password_hash'])) {
            jsonResponse([
                "success" => false,
                "error" => "E-mail ou senha incorretos."
            ], 401);
        }

        ensureSchema($pdo);

        $token = bin2hex(random_bytes(32));
        $pdo->prepare("INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)")
            ->execute([hash('sha256', $token), $user['id']]);

        jsonResponse([
            "success" => true,
            "userId" => $user['id'],
            "name" => $user['name'],
            "email" => $user['email'],
            "token" => $token
        ]);
        
    }

    if ($method === 'POST' && $subRoute === 'logout') {
        $token = getAuthToken();
        if ($token !== '') {
            $pdo->prepare("DELETE FROM sessions WHERE token_hash = ?")->execute([hash('sha256', $token)]);
        }
        jsonResponse(["success" => true]);
    }

    /*jsonResponse([
        "success" => false,
        "error" => "Rota de autenticação inválida: " . $subRoute
    ], 404);*/
}

// -------------------------------------------------------------------
// ANCHORS
// -------------------------------------------------------------------
function handleAnchors($pdo, $uid, $method, $id, $subRoute, $subId, $input) {
    // LIST ALL
    if ($method === 'GET' && !$id) {
        $stmt = $pdo->prepare("SELECT * FROM anchors WHERE user_id = ? ORDER BY id DESC");
        $stmt->execute([$uid]);
        $anchors = $stmt->fetchAll();
        $now = nowBrasilia();
        foreach ($anchors as &$a) {
            $a['checklist'] = json_decode($a['checklist'] ?? '[]', true) ?? [];
            $a['triggerMode'] = $a['trigger_mode'] ?? 'exit';
            $a['scheduleMode'] = $a['schedule_mode'] ?? 'always';
            $a['scheduleDate'] = $a['schedule_date'] ?? null;
            $a['recurDays']    = parseDays($a['recur_days'] ?? '');
            $a['validFrom']    = $a['valid_from'] ?? null;
            $a['validUntil']   = $a['valid_until'] ?? null;
            $a['timeStart']    = !empty($a['time_start']) ? substr($a['time_start'], 0, 5) : null;
            $a['timeEnd']      = !empty($a['time_end']) ? substr($a['time_end'], 0, 5) : null;
            $a['activeNow']    = isAnchorActive($a, $now);
        }
        unset($a);
        jsonResponse($anchors);
    }

    // CREATE
    if ($method === 'POST' && !$id) {
        $name        = $input['name'] ?? '';
        $lat         = $input['lat'] ?? 0;
        $lng         = $input['lng'] ?? 0;
        $radius      = $input['radius'] ?? 100;
        $sound       = $input['sound'] ?? 'beep';
        $address     = $input['address'] ?? null;
        $color       = $input['color'] ?? '#4ade80';
        $triggerMode = $input['triggerMode'] ?? 'exit';
        $checklist   = json_encode(normalizeChecklist($input['checklist'] ?? []));

        $sc = parseSchedule($input);

        $stmt = $pdo->prepare("INSERT INTO anchors 
            (name, lat, lng, radius, sound, address, color, trigger_mode, checklist, user_id,
             schedule_mode, schedule_date, recur_days, valid_from, valid_until, time_start, time_end) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        $stmt->execute([$name, $lat, $lng, $radius, $sound, $address, $color, $triggerMode, $checklist, $uid,
            $sc['schedule_mode'], $sc['schedule_date'], $sc['recur_days'], $sc['valid_from'], $sc['valid_until'], $sc['time_start'], $sc['time_end']]);

        jsonResponse(["status" => "success", "id" => $pdo->lastInsertId()], 201);
    }

    // UPDATE
    if ($method === 'PUT' && $id && !$subRoute) {
        $fields = [];
        $values = [];

        if (isset($input['name']))     { $fields[] = 'name = ?'; $values[] = $input['name']; }
        if (isset($input['lat']))      { $fields[] = 'lat = ?'; $values[] = $input['lat']; }
        if (isset($input['lng']))      { $fields[] = 'lng = ?'; $values[] = $input['lng']; }
        if (isset($input['radius']))   { $fields[] = 'radius = ?'; $values[] = $input['radius']; }
        if (isset($input['sound']))    { $fields[] = 'sound = ?'; $values[] = $input['sound']; }
        if (isset($input['address']))  { $fields[] = 'address = ?'; $values[] = $input['address']; }
        if (isset($input['color']))    { $fields[] = 'color = ?'; $values[] = $input['color']; }
        if (isset($input['triggerMode'])) { $fields[] = 'trigger_mode = ?'; $values[] = $input['triggerMode']; }
        if (isset($input['checklist'])) { $fields[] = 'checklist = ?'; $values[] = json_encode(normalizeChecklist($input['checklist'])); }
        if (array_key_exists('scheduleMode', $input)) {
            foreach (parseSchedule($input) as $col => $val) { $fields[] = "$col = ?"; $values[] = $val; }
        }

        if (empty($fields)) {
            jsonResponse(["status" => "error", "message" => "Nenhum campo para atualizar."], 400);
        }

        $values[] = $id;
        $values[] = $uid;
        $stmt = $pdo->prepare("UPDATE anchors SET " . implode(', ', $fields) . " WHERE id = ? AND user_id = ?");
        $stmt->execute($values);

        jsonResponse(["status" => "success", "message" => "Âncora atualizada."]);
    }

    // DELETE
    if ($method === 'DELETE' && $id && !$subRoute) {
        $own = $pdo->prepare("DELETE FROM anchors WHERE id = ? AND user_id = ?");
        $own->execute([$id, $uid]);
        if ($own->rowCount() === 0) {
            jsonResponse(["status" => "error", "message" => "Ancora não encontrada."], 404);
        }
        $pdo->prepare("DELETE FROM anchor_states WHERE anchor_id = ?")->execute([$id]);
        jsonResponse(["status" => "success", "message" => "Âncora removida."]);
    }

    // CHECKLIST SUB-ROUTES
    if ($id && $subRoute === 'checklist') {
        $stmt = $pdo->prepare("SELECT checklist FROM anchors WHERE id = ? AND user_id = ?");
        $stmt->execute([$id, $uid]);
        $row = $stmt->fetch();

        if (!$row) {
            jsonResponse(["status" => "error", "message" => "Ancora não encontrada."], 404);
        }

        $checklist = normalizeChecklist(json_decode($row['checklist'] ?? '[]', true));

        // GET /api/anchors/{id}/checklist
        if ($method === 'GET') {
            jsonResponse($checklist);
        }

        // POST /api/anchors/{id}/checklist
        if ($method === 'POST' && !$subId) {
            $text = trim($input['text'] ?? '');
            if (!$text) {
                jsonResponse(["status" => "error", "message" => "Texto obrigatorio."], 400);
            }

            $newId = 1;
            foreach ($checklist as $item) {
                if (isset($item['id']) && $item['id'] >= $newId) {
                    $newId = $item['id'] + 1;
                }
            }

            $checklist[] = [
                'id'        => $newId,
                'text'      => $text,
                'completed' => false,
                'iconUrl'   => $input['iconUrl'] ?? null
            ];

            $pdo->prepare("UPDATE anchors SET checklist = ? WHERE id = ?")
                ->execute([json_encode($checklist), $id]);

            jsonResponse(["status" => "success", "id" => $newId], 201);
        }

        // PUT /api/anchors/{id}/checklist/{itemId}
        if ($method === 'PUT' && $subId) {
            $found = false;
            foreach ($checklist as &$item) {
                if ($item['id'] == $subId) {
                    if (isset($input['completed'])) $item['completed'] = (bool) $input['completed'];
                    if (isset($input['text'])) $item['text'] = $input['text'];
                    $found = true;
                    break;
                }
            }
            unset($item);

            if (!$found) {
                jsonResponse(["status" => "error", "message" => "Item não encontrado."], 404);
            }

            $pdo->prepare("UPDATE anchors SET checklist = ? WHERE id = ?")
                ->execute([json_encode($checklist), $id]);

            jsonResponse(["status" => "success"]);
        }

        // DELETE /api/anchors/{id}/checklist/{itemId}
        if ($method === 'DELETE' && $subId) {
            $checklist = array_values(array_filter($checklist, fn($item) => $item['id'] != $subId));

            $pdo->prepare("UPDATE anchors SET checklist = ? WHERE id = ?")
                ->execute([json_encode($checklist), $id]);

            jsonResponse(["status" => "success"]);
        }
    }

    jsonResponse(["status" => "error", "message" => "Rota de âncora inválida."], 404);
}

// -------------------------------------------------------------------
// CHECK LOCATION
// -------------------------------------------------------------------
function handleCheck($pdo, $uid, $method, $input) {
    //if ($method !== 'POST') {
    //    jsonResponse(["status" => "error", "message" => "Method not allowed."], 405);
    //}
	
    $lat = $input['lat'] ?? 0;
    $lng = $input['lng'] ?? 0;

    // 1. Busca todas as âncoras
    $stmt = $pdo->prepare("SELECT * FROM anchors WHERE user_id = ?");
    $stmt->execute([$uid]);
    $anchors = $stmt->fetchAll(PDO::FETCH_ASSOC);

    if (empty($anchors)) {
        jsonResponse(["results" => []]);
    }

    // 2. Busca todos os estados de uma vez só usando IN (...) para evitar N+1
    $anchorIds = array_column($anchors, 'id');
    $inQuery = implode(',', array_fill(0, count($anchorIds), '?'));
    $statesStmt = $pdo->prepare("SELECT anchor_id, was_inside FROM anchor_states WHERE anchor_id IN ($inQuery)");
    $statesStmt->execute($anchorIds);

    // Organiza os estados em um mapa associativo [anchor_id => was_inside]
    $statesMap = [];
    while ($row = $statesStmt->fetch(PDO::FETCH_ASSOC)) {
        $statesMap[$row['anchor_id']] = (bool) $row['was_inside'];
    }

    $results = [];
    $now = nowBrasilia();

    // Prepara os statements FORA do loop para reuso (performance)
    $updateStateStmt = $pdo->prepare("UPDATE anchor_states SET was_inside = ? WHERE anchor_id = ?");
    $insertStateStmt = $pdo->prepare("INSERT INTO anchor_states (anchor_id, was_inside) VALUES (?, ?) ON DUPLICATE KEY UPDATE was_inside = VALUES(was_inside)");
    $insertHistoryStmt = $pdo->prepare("INSERT INTO history (anchor_id, anchor_name, type, distance, user_id, utc, `timestamp`) VALUES (?, ?, ?, ?, ?, 1, ?)");

    // Opcional: Envolver em transação para garantir integridade
    $pdo->beginTransaction();

    try {
        foreach ($anchors as $a) {
            $id = $a['id'];
            $distance = haversine($a['lat'], $a['lng'], $lat, $lng);
            $isInside = $distance <= ($a['radius'] ?? 100);
            $mode = $a['trigger_mode'] ?? 'exit';

            // Pega o estado anterior do mapa em memória (sem query nova!)
            $wasInside = $statesMap[$id] ?? false;
            $hasState = isset($statesMap[$id]);

            if ($mode === 'enter') {
                $trigger = (!$wasInside && $isInside);
            } else {
                $trigger = ($wasInside && !$isInside);
            }

            // Fora da data/horário agendado o estado continua sendo acompanhado, mas o alarme NÃO dispara
            $active = isAnchorActive($a, $now);
            $trigger = $trigger && $active;

            // Atualiza ou insere o estado
            $isInsideInt = $isInside ? 1 : 0;
            if ($hasState) {
                $updateStateStmt->execute([$isInsideInt, $id]);
            } else {
                $insertStateStmt->execute([$id, $isInsideInt]);
            }

            // Log history on trigger
            if ($trigger) {
                $type = ($mode === 'enter') ? 'return' : 'departure';
                $insertHistoryStmt->execute([$id, $a['name'], $type, round($distance), $uid, gmdate('Y-m-d H:i:s')]);
            }

            $results[] = [
                'anchorId' => (int) $id,
                'isInside' => $isInside,
                'trigger'  => $trigger,
                'active'   => $active,
                'distance' => round($distance)
            ];
        }

        $pdo->commit();
    } catch (\Exception $e) {
        $pdo->rollBack();
        throw $e;
    }

    jsonResponse(["results" => $results]);
}

// -------------------------------------------------------------------
// HISTORY
// -------------------------------------------------------------------
function handleHistory($pdo, $uid, $method, $input = []) {
    if ($method === 'GET') {
        $stmt = $pdo->prepare("
            SELECT id, anchor_id AS anchorId, anchor_name AS anchorName, type, distance, `timestamp`, utc
            FROM history
            WHERE user_id = ?
        ");
        $stmt->execute([$uid]);
        $rows = $stmt->fetchAll();
        $utcTz = new DateTimeZone('UTC');
        $offset = (int) ($GLOBALS['serverOffsetSec'] ?? 0);
        foreach ($rows as &$r) {
            $dt = new DateTimeImmutable($r['timestamp'], $utcTz);
            if (!(int) $r['utc']) {
                // registro antigo: estava no fuso do servidor; volta para UTC real
                $dt = $dt->modify(($offset >= 0 ? '-' : '+') . abs($offset) . ' seconds');
            }
            $r['timestamp'] = $dt->format('Y-m-d\TH:i:s\Z');
            unset($r['utc']);
        }
        unset($r);
        usort($rows, fn($x, $y) => strcmp($y['timestamp'], $x['timestamp']) ?: ($y['id'] <=> $x['id']));
        jsonResponse($rows);
    }

    // Registro manual (botão "Simular Saída"): grava o evento no histórico do usuário
    if ($method === 'POST') {
        $anchorId = $input['anchorId'] ?? null;
        $type = (($input['type'] ?? 'departure') === 'return') ? 'return' : 'departure';
        $stmt = $pdo->prepare("SELECT id, name FROM anchors WHERE id = ? AND user_id = ?");
        $stmt->execute([$anchorId, $uid]);
        $anchor = $stmt->fetch();
        if (!$anchor) {
            jsonResponse(["status" => "error", "message" => "Ancora não encontrada."], 404);
        }
        $pdo->prepare("INSERT INTO history (anchor_id, anchor_name, type, distance, user_id, utc, `timestamp`) VALUES (?, ?, ?, ?, ?, 1, ?)")
            ->execute([$anchor['id'], $anchor['name'], $type, (int) ($input['distance'] ?? 0), $uid, gmdate('Y-m-d H:i:s')]);
        jsonResponse(["status" => "success"], 201);
    }

    if ($method === 'DELETE') {
        $pdo->prepare("DELETE FROM history WHERE user_id = ?")->execute([$uid]);
        jsonResponse(["status" => "success", "message" => "Histórico apagado."]);
    }

    jsonResponse(["status" => "error", "message" => "Method not allowed."], 405);
}

// -------------------------------------------------------------------
// SETTINGS
// -------------------------------------------------------------------
function handleSettings($pdo, $uid, $method, $input) {
    if ($method === 'GET') {
        $stmt = $pdo->prepare("SELECT notify, sound, default_radius as defaultRadius FROM settings WHERE user_id = ?");
        $stmt->execute([$uid]);
        $settings = $stmt->fetch();
        if (!$settings) {
            $settings = ['notify' => 1, 'sound' => 1, 'defaultRadius' => 100];
        }
        $settings['notify'] = (bool) $settings['notify'];
        $settings['sound'] = (bool) $settings['sound'];
        $settings['defaultRadius'] = (int) $settings['defaultRadius'];
        jsonResponse($settings);
    }

    if ($method === 'PUT') {
        // garante a linha de configurações do usuário
        $pdo->prepare("INSERT IGNORE INTO settings (user_id) VALUES (?)")->execute([$uid]);

        $fields = [];
        $values = [];

        if (isset($input['notify'])) {
            $fields[] = 'notify = ?';
            $values[] = $input['notify'] ? 1 : 0;
        }
        if (isset($input['sound'])) {
            $fields[] = 'sound = ?';
            $values[] = $input['sound'] ? 1 : 0;
        }
        if (isset($input['defaultRadius'])) {
            $fields[] = 'default_radius = ?';
            $values[] = (int) $input['defaultRadius'];
        }

        if (!empty($fields)) {
            $values[] = $uid;
            $stmt = $pdo->prepare("UPDATE settings SET " . implode(', ', $fields) . " WHERE user_id = ?");
            $stmt->execute($values);
        }

        jsonResponse(["status" => "success"]);
    }

    jsonResponse(["status" => "error", "message" => "Method not allowed."], 405);
}

// -------------------------------------------------------------------
// USER / PROFILE
// -------------------------------------------------------------------
function handleUser($pdo, $uid, $method, $id, $input) {
    // Cada usuário só acessa o próprio perfil
    if ($id !== null && $id !== 'me' && (int) $id !== $uid) {
        jsonResponse(["status" => "error", "message" => "Acesso negado."], 403);
    }

    if ($method === 'PUT') {
        $fields = [];
        $values = [];
        if (isset($input['name']) && trim($input['name']) !== '') {
            $fields[] = 'name = ?';
            $values[] = trim($input['name']);
        }
        if (array_key_exists('photoUrl', $input)) {
            $photo = $input['photoUrl'];
            if ($photo !== null && (!is_string($photo) || strlen($photo) > 3000000)) {
                jsonResponse(["status" => "error", "message" => "Foto invalida ou grande demais."], 400);
            }
            $fields[] = 'photo_url = ?';
            $values[] = $photo;
        }
        if (empty($fields)) {
            jsonResponse(["status" => "error", "message" => "Nada para atualizar."], 400);
        }
        $values[] = $uid;
        $pdo->prepare("UPDATE users SET " . implode(', ', $fields) . " WHERE id = ?")->execute($values);
        jsonResponse(["status" => "success"]);
    }

    if ($method !== 'GET') {
        jsonResponse(["status" => "error", "message" => "Method not allowed."], 405);
    }

    $stmt = $pdo->prepare("SELECT id, name, email, photo_url as photoUrl FROM users WHERE id = ?");
    $stmt->execute([$uid]);
    $user = $stmt->fetch();

    if (!$user) {
        jsonResponse(["status" => "error", "message" => "Usuário não encontrado."], 404);
    }

    jsonResponse($user);
}
