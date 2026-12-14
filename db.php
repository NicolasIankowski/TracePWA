<?php
/**
 * db.php - MySQL PDO para InfinityFree
 * Preencha as credenciais abaixo com os dados do seu painel InfinityFree
 */

// ═══════════════════════════════════════════
// CONFIGURAÇÃO DO BANCO - INFINITYFREE
// ═══════════════════════════════════════════
// As credenciais ficam em db.config.php (NAO vai pro GitHub).
// Copie db.config.example.php para db.config.php e preencha.
$__cfg = __DIR__ . '/db.config.php';
if (!is_file($__cfg)) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    die(json_encode(['error' => 'db.config.php nao encontrado no servidor']));
}
require $__cfg;
define('DB_CHARSET', 'utf8mb4');
function getDb() {
    static $pdo = null;
    if ($pdo !== null) return $pdo;
    try {
        $dsn = 'mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=' . DB_CHARSET;
        $pdo = new PDO($dsn, DB_USER, DB_PASS, [
            PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES   => false,
        ]);
        return $pdo;
    } catch (PDOException $e) {
        http_response_code(500);
        header('Content-Type: application/json');
        echo json_encode(['error' => 'DB connection failed: ' . $e->getMessage()]);
        exit;
    }
}

// ═══════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════
function haversine($lat1, $lon1, $lat2, $lon2) {
    $R = 6371000;
    $toRad = M_PI / 180;
    $dLat = ($lat2 - $lat1) * $toRad;
    $dLon = ($lon2 - $lon1) * $toRad;
    $a = sin($dLat / 2) ** 2
       + cos($lat1 * $toRad) * cos($lat2 * $toRad) * sin($dLon / 2) ** 2;
    return $R * 2 * atan2(sqrt($a), sqrt(1 - $a));
}

function nowIso() {
    return date('Y-m-d H:i:s');
}

// ═══════════════════════════════════════════
// ANCHORS
// ═══════════════════════════════════════════
function getAnchors() {
    $db = getDb();
    $stmt = $db->query('SELECT * FROM anchors ORDER BY created_at DESC');
    $rows = $stmt->fetchAll();
    foreach ($rows as &$row) {
        $row['triggered'] = (bool)$row['triggered'];
        $row['checklist'] = getChecklist($row['id']);
    }
    return $rows;
}

function getAnchor($id) {
    $db = getDb();
    $stmt = $db->prepare('SELECT * FROM anchors WHERE id = ?');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    if ($row) {
        $row['triggered'] = (bool)$row['triggered'];
        $row['checklist'] = getChecklist($id);
    }
    return $row;
}

function createAnchor($data) {
    $db = getDb();
    $id = round(microtime(true) * 1000);
    $stmt = $db->prepare('INSERT INTO anchors (id, name, lat, lng, radius, sound, trigger_mode, address, color, created_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        $id,
        $data['name'] ?? 'Nova Ancora',
        $data['lat'] ?? 0,
        $data['lng'] ?? 0,
        $data['radius'] ?? 100,
        $data['sound'] ?? 'beep',
        $data['triggerMode'] ?? 'exit',
        $data['address'] ?? null,
        $data['color'] ?? '#4ade80',
        nowIso()
    ]);
    return getAnchor($id);
}

function updateAnchor($id, $data) {
    $db = getDb();
    $fields = [];
    $vals = [];
    $map = [
        'name' => 'name', 'lat' => 'lat', 'lng' => 'lng', 'radius' => 'radius',
        'sound' => 'sound', 'triggerMode' => 'trigger_mode', 'address' => 'address',
        'color' => 'color', 'triggered' => 'triggered'
    ];
    foreach ($map as $jsonKey => $dbKey) {
        if (isset($data[$jsonKey])) {
            $fields[] = "$dbKey = ?";
            $vals[] = $data[$jsonKey];
        }
    }
    if (empty($fields)) return getAnchor($id);
    $vals[] = $id;
    $sql = 'UPDATE anchors SET ' . implode(', ', $fields) . ' WHERE id = ?';
    $db->prepare($sql)->execute($vals);
    return getAnchor($id);
}

function deleteAnchor($id) {
    $db = getDb();
    $db->prepare('DELETE FROM anchors WHERE id = ?')->execute([$id]);
    return true;
}

// ═══════════════════════════════════════════
// CHECKLIST
// ═══════════════════════════════════════════
function getChecklist($anchorId) {
    $db = getDb();
    $stmt = $db->prepare('SELECT * FROM checklist_items WHERE anchor_id = ? ORDER BY created_at');
    $stmt->execute([$anchorId]);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$row) {
        $row['completed'] = (bool)$row['completed'];
    }
    return $rows;
}

function createChecklistItem($anchorId, $data) {
    $db = getDb();
    $id = round(microtime(true) * 1000);
    $db->prepare('INSERT INTO checklist_items (id, anchor_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)')
       ->execute([$id, $anchorId, $data['text'] ?? '', nowIso()]);
    return ['id' => $id, 'text' => $data['text'] ?? '', 'completed' => false, 'createdAt' => nowIso()];
}

function updateChecklistItem($anchorId, $itemId, $data) {
    $db = getDb();
    $fields = [];
    $vals = [];
    if (isset($data['completed'])) { $fields[] = 'completed = ?'; $vals[] = $data['completed'] ? 1 : 0; }
    if (!empty($data['text'])) { $fields[] = 'text = ?'; $vals[] = $data['text']; }
    if (empty($fields)) return null;
    $vals[] = $itemId;
    $vals[] = $anchorId;
    $sql = 'UPDATE checklist_items SET ' . implode(', ', $fields) . ' WHERE id = ? AND anchor_id = ?';
    $db->prepare($sql)->execute($vals);
    $stmt = $db->prepare('SELECT * FROM checklist_items WHERE id = ?');
    $stmt->execute([$itemId]);
    $row = $stmt->fetch();
    if ($row) $row['completed'] = (bool)$row['completed'];
    return $row;
}

function deleteChecklistItem($anchorId, $itemId) {
    $db = getDb();
    $db->prepare('DELETE FROM checklist_items WHERE id = ? AND anchor_id = ?')->execute([$itemId, $anchorId]);
    return true;
}

// ═══════════════════════════════════════════
// SETTINGS
// ═══════════════════════════════════════════
function getSettings() {
    $db = getDb();
    $stmt = $db->query('SELECT * FROM settings WHERE id = 1');
    $row = $stmt->fetch();
    if (!$row) {
        $db->query("INSERT INTO settings (id) VALUES (1)");
        $row = ['id'=>1,'notify'=>1,'sound'=>1,'default_radius'=>100,'map_type'=>'satellite'];
    }
    return [
        'notify'        => (bool)$row['notify'],
        'sound'         => (bool)$row['sound'],
        'defaultRadius' => (int)$row['default_radius'],
        'mapType'       => $row['map_type']
    ];
}

function updateSettings($data) {
    $db = getDb();
    $fields = [];
    $vals = [];
    $map = ['notify' => 'notify', 'sound' => 'sound', 'defaultRadius' => 'default_radius', 'mapType' => 'map_type'];
    foreach ($map as $jsonKey => $dbKey) {
        if (isset($data[$jsonKey])) {
            $fields[] = "$dbKey = ?";
            $vals[] = is_bool($data[$jsonKey]) ? ($data[$jsonKey] ? 1 : 0) : $data[$jsonKey];
        }
    }
    if (!empty($fields)) {
        $vals[] = 1;
        $sql = 'UPDATE settings SET ' . implode(', ', $fields) . ' WHERE id = ?';
        $db->prepare($sql)->execute($vals);
    }
    return getSettings();
}

// ═══════════════════════════════════════════
// HISTORY
// ═══════════════════════════════════════════
function getHistory() {
    $db = getDb();
    $stmt = $db->query('SELECT * FROM history ORDER BY timestamp DESC LIMIT 200');
    $rows = $stmt->fetchAll();
    foreach ($rows as &$row) {
        $row['timestamp'] = str_replace(' ', 'T', $row['timestamp']) . '+00:00';
    }
    return $rows;
}

function addHistory($data) {
    $db = getDb();
    $db->prepare('INSERT INTO history (type, anchor_id, anchor_name, lat, lng, distance, timestamp)
                   VALUES (?, ?, ?, ?, ?, ?, ?)')
       ->execute([
           $data['type'], $data['anchorId'], $data['anchorName'],
           $data['lat'], $data['lng'], $data['distance'], nowIso()
       ]);
}

// ═══════════════════════════════════════════
// GEO CHECK (trigger logic)
// ═══════════════════════════════════════════
function checkLocation($lat, $lng) {
    $db = getDb();
    $anchors = getAnchors();
    $results = [];
    $anyTrigger = false;

    foreach ($anchors as $a) {
        $dist = haversine($lat, $lng, (float)$a['lat'], (float)$a['lng']);
        $isInside = $dist <= (int)$a['radius'];
        $trigger = false;
        $mode = $a['trigger_mode'] ?? 'exit';
        $wasTriggered = (bool)$a['triggered'];

        if ($mode === 'exit') {
            if (!$isInside && !$wasTriggered) {
                $trigger = true;
                $db->prepare('UPDATE anchors SET triggered = 1 WHERE id = ?')->execute([$a['id']]);
                addHistory(['type'=>'departure','anchorId'=>$a['id'],'anchorName'=>$a['name'],'lat'=>$lat,'lng'=>$lng,'distance'=>round($dist)]);
                $anyTrigger = true;
            } elseif ($isInside && $wasTriggered) {
                $db->prepare('UPDATE anchors SET triggered = 0 WHERE id = ?')->execute([$a['id']]);
                addHistory(['type'=>'return','anchorId'=>$a['id'],'anchorName'=>$a['name'],'lat'=>$lat,'lng'=>$lng,'distance'=>round($dist)]);
            }
        } else { // enter mode
            if ($isInside && !$wasTriggered) {
                $trigger = true;
                $db->prepare('UPDATE anchors SET triggered = 1 WHERE id = ?')->execute([$a['id']]);
                addHistory(['type'=>'arrival','anchorId'=>$a['id'],'anchorName'=>$a['name'],'lat'=>$lat,'lng'=>$lng,'distance'=>round($dist)]);
                $anyTrigger = true;
            } elseif (!$isInside && $wasTriggered) {
                $db->prepare('UPDATE anchors SET triggered = 0 WHERE id = ?')->execute([$a['id']]);
                addHistory(['type'=>'leave','anchorId'=>$a['id'],'anchorName'=>$a['name'],'lat'=>$lat,'lng'=>$lng,'distance'=>round($dist)]);
            }
        }

        $results[] = [
            'anchorId'    => $a['id'],
            'anchorName'  => $a['name'],
            'distance'    => round($dist),
            'isInside'    => $isInside,
            'trigger'     => $trigger,
            'triggerMode' => $mode,
            'sound'       => $a['sound'] ?? 'beep',
            'color'       => $a['color'] ?? '#4ade80'
        ];
    }
    return ['results' => $results, 'anyTrigger' => $anyTrigger];
}
