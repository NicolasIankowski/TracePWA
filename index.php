<?php
/**
 * PWA Trace v2.2 — Back-end PHP + MySQL (InfinityFree)
 */

require_once __DIR__ . '/db.php';
define('PUBLIC_DIR', __DIR__ . '/public');

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$scriptName = $_SERVER['SCRIPT_NAME'];
$basePath   = rtrim(dirname($scriptName), '/');
if ($basePath === '' || $basePath === '/') $basePath = '';

$uri    = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'];

if ($basePath !== '' && strpos($uri, $basePath) === 0) {
    $route = substr($uri, strlen($basePath));
} else {
    $route = $uri;
}
if ($route === '') $route = '/';

// API
if (strpos($route, '/api/') === 0) {
    header('Content-Type: application/json');
    handleApi($route, $method);
    exit;
}

// Static files
$staticFile = PUBLIC_DIR . $route;
if ($route === '/') {
    serveFile(PUBLIC_DIR . '/index.html', $basePath);
} elseif (file_exists($staticFile) && is_file($staticFile)) {
    serveFile($staticFile, $basePath);
} else {
    http_response_code(404);
    echo 'Not Found';
}

function serveFile($path, $basePath) {
    $ext = strtolower(pathinfo($path, PATHINFO_EXTENSION));
    $types = [
        'html' => 'text/html; charset=utf-8',
        'js'   => 'application/javascript; charset=utf-8',
        'css'  => 'text/css; charset=utf-8',
        'json' => 'application/json; charset=utf-8',
        'svg'  => 'image/svg+xml',
        'png'  => 'image/png',
        'jpg'  => 'image/jpeg',
        'jpeg' => 'image/jpeg',
    ];
    header('Content-Type: ' . ($types[$ext] ?? 'text/plain'));
    $content = file_get_contents($path);
    if ($ext === 'html') {
        $inject = "<script>window.API_BASE='$basePath';</script>";
        $content = str_replace('<head>', "<head>\n  $inject", $content);
    }
    echo $content;
}

function handleApi($route, $method) {
    // GET /api/anchors
    if ($route === '/api/anchors' && $method === 'GET') {
        jsonOut(getAnchors());
        return;
    }

    // POST /api/anchors
    if ($route === '/api/anchors' && $method === 'POST') {
        jsonOut(createAnchor(getInput()));
        return;
    }

    // GET /api/anchors/:id
    if (preg_match('#^/api/anchors/(\d+)$#', $route, $m) && $method === 'GET') {
        $a = getAnchor($m[1]);
        if (!$a) { jsonOut(['error' => 'Not found'], 404); return; }
        jsonOut($a);
        return;
    }

    // PUT /api/anchors/:id
    if (preg_match('#^/api/anchors/(\d+)$#', $route, $m) && $method === 'PUT') {
        $a = updateAnchor($m[1], getInput());
        if (!$a) { jsonOut(['error' => 'Not found'], 404); return; }
        jsonOut($a);
        return;
    }

    // DELETE /api/anchors/:id
    if (preg_match('#^/api/anchors/(\d+)$#', $route, $m) && $method === 'DELETE') {
        deleteAnchor($m[1]);
        jsonOut(['ok' => true]);
        return;
    }

    // GET /api/anchors/:id/checklist
    if (preg_match('#^/api/anchors/(\d+)/checklist$#', $route, $m) && $method === 'GET') {
        jsonOut(getChecklist($m[1]));
        return;
    }

    // POST /api/anchors/:id/checklist
    if (preg_match('#^/api/anchors/(\d+)/checklist$#', $route, $m) && $method === 'POST') {
        jsonOut(createChecklistItem($m[1], getInput()));
        return;
    }

    // PUT /api/anchors/:id/checklist/:itemId
    if (preg_match('#^/api/anchors/(\d+)/checklist/(\d+)$#', $route, $m) && $method === 'PUT') {
        $item = updateChecklistItem($m[1], $m[2], getInput());
        if (!$item) { jsonOut(['error' => 'Item not found'], 404); return; }
        jsonOut($item);
        return;
    }

    // DELETE /api/anchors/:id/checklist/:itemId
    if (preg_match('#^/api/anchors/(\d+)/checklist/(\d+)$#', $route, $m) && $method === 'DELETE') {
        deleteChecklistItem($m[1], $m[2]);
        jsonOut(['ok' => true]);
        return;
    }

    // GET /api/settings
    if ($route === '/api/settings' && $method === 'GET') {
        jsonOut(getSettings());
        return;
    }

    // PUT /api/settings
    if ($route === '/api/settings' && $method === 'PUT') {
        jsonOut(updateSettings(getInput()));
        return;
    }

    // GET /api/history
    if ($route === '/api/history' && $method === 'GET') {
        jsonOut(getHistory());
        return;
    }

    // POST /api/check
    if ($route === '/api/check' && $method === 'POST') {
        $in = getInput();
        jsonOut(checkLocation($in['lat'] ?? 0, $in['lng'] ?? 0));
        return;
    }

    jsonOut(['error' => 'Route not found'], 404);
}

function getInput() {
    $raw = file_get_contents('php://input');
    return json_decode($raw, true) ?? [];
}

function jsonOut($payload, $code = 200) {
    http_response_code($code);
    echo json_encode($payload, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
}
