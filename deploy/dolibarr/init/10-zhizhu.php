<?php
// Runs once, at the end of the first start of the official Dolibarr image (mounted into docker-init.d).
// Sets up what 知筑 needs and a small set of invented stock to look at. Running it again changes nothing.
//   - stock may not go below zero (Dolibarr's own default allows it);
//   - a user "zhizhu" who may read products and read / book stock, nothing else. Its API key is made here and
//     shown nowhere: an administrator reads it on that user's card in Dolibarr.
//   - two warehouses and seven items with an opening stock, unless DOLI_ZHIZHU_DEMO=0 or stock already exists.
if (PHP_SAPI !== 'cli') exit(1);
$root = getenv('DOLI_HTDOCS') ?: (is_file('/var/www/html/master.inc.php') ? '/var/www/html' : '/var/www/htdocs');
require_once $root.'/master.inc.php';
require_once DOL_DOCUMENT_ROOT.'/core/lib/admin.lib.php';
require_once DOL_DOCUMENT_ROOT.'/user/class/user.class.php';
require_once DOL_DOCUMENT_ROOT.'/product/class/product.class.php';
require_once DOL_DOCUMENT_ROOT.'/product/stock/class/entrepot.class.php';
require_once DOL_DOCUMENT_ROOT.'/product/stock/class/mouvementstock.class.php';

function stop_with($what, $object = null)
{
	fwrite(STDERR, '[zhizhu] '.$what.($object ? ': '.($object->error ?: implode(', ', (array) $object->errors)) : '')."\n");
	exit(1);
}
$admin = new User($db);
if ($admin->fetch(0, getenv('DOLI_ADMIN_LOGIN') ?: 'admin') <= 0) stop_with('no administrator found', $admin);
$admin->loadRights();
$user = $admin;

foreach (array('modUser' => 'user', 'modSociete' => 'societe', 'modProduct' => 'product', 'modStock' => 'stock', 'modApi' => 'api') as $module => $key) {
	if (!isModEnabled($key)) activateModule($module);
}
$conf->setValues($db);
$langs->setDefaultLang('en_US');
dolibarr_set_const($db, 'STOCK_DISALLOW_NEGATIVE_TRANSFER', '1', 'chaine', 0, '', 1);
dolibarr_set_const($db, 'MAIN_LANG_DEFAULT', getenv('DOLI_LANG') ?: 'ja_JP', 'chaine', 0, '', 1);
// The sign-in page is open to the internet: ten wrong passwords in a day and that address is refused until the next
// day (Dolibarr counts what its log holds, and logs failures only when told to). dolibarr-admin-password clears it.
dolibarr_set_const($db, 'MAIN_LOGEVENTS_USER_LOGIN_FAILED', '1', 'chaine', 0, '', 0);
dolibarr_set_const($db, 'MAIN_SECURITY_MAX_NUMBER_FAILED_AUTH', '9', 'chaine', 0, '', 0);
// Nobody uploads program code through the page, not even an administrator.
if (!file_exists(DOL_DATA_ROOT.'/installmodules.lock')) touch(DOL_DATA_ROOT.'/installmodules.lock');

$api = new User($db);
if ($api->fetch(0, 'zhizhu') <= 0) {
	$api = new User($db);
	$api->login = 'zhizhu';
	$api->lastname = 'Zhizhu connector';
	$api->admin = 0;
	$api->employee = 0;
	$api->entity = 1;
	$api->api_key = bin2hex(random_bytes(24));
	if ($api->create($admin) <= 0) stop_with('could not create the user', $api);
	// create() does not store the key; no password is set, so nobody can sign in with this user.
	if ($api->update($admin) < 0) stop_with('could not store the key', $api);
	// 31 read products, 1001 read stock, 1002 book stock through the API, 1004/1005 read and create movements.
	foreach (array(31, 1001, 1002, 1004, 1005) as $right) if ($api->addrights($right) < 0) stop_with('could not grant right '.$right, $api);
	echo "[zhizhu] user created\n";
}

if (getenv('DOLI_ZHIZHU_DEMO') === '0') { echo "[zhizhu] done, no sample stock\n"; exit(0); }
$have = $db->fetch_object($db->query('SELECT COUNT(*) AS n FROM '.MAIN_DB_PREFIX.'stock_mouvement'));
if ($have && $have->n > 0) { echo "[zhizhu] stock movements exist, sample stock left alone\n"; exit(0); }
$ja = strpos(getenv('DOLI_LANG') ?: 'ja_JP', 'ja') === 0;
$zh = strpos(getenv('DOLI_LANG') ?: 'ja_JP', 'zh') === 0;
$name = function ($c, $j, $e) use ($ja, $zh) { return $ja ? $j : ($zh ? $c : $e); };
$houses = array();
foreach (array(array('HQ-01', $name('本社仓库', '本社倉庫', 'Head office')), array('F1-01', $name('第一工厂仓库', '第一工場倉庫', 'Factory 1'))) as $h) {
	$w = new Entrepot($db);
	if ($w->fetch(0, $h[0]) <= 0) {
		$w = new Entrepot($db);
		$w->ref = $w->label = $h[0];
		$w->lieu = $h[1];
		$w->description = $name('虚构的演示数据', '架空のデモデータ', 'Invented sample data');
		$w->statut = 1;
		if ($w->create($admin) <= 0) stop_with('could not create warehouse '.$h[0], $w);
	}
	$houses[] = $w->id;
}
// code, names, price, stock in warehouse 1 and 2, stock alert level
$items = array(
	array('DB-1001', '深沟球轴承 6204', '深溝玉軸受 6204', 'Deep groove ball bearing 6204', 18, 400, 60, 100),
	array('DB-1002', '伺服电机 750W', 'サーボモーター 750W', 'Servo motor 750W', 2100, 12, 2, 5),
	array('DB-1003', '直线导轨 HG20 600mm', 'リニアガイド HG20 600mm', 'Linear guide HG20 600mm', 560, 40, 0, 20),
	array('DB-1004', '同步带 5M-450', 'タイミングベルト 5M-450', 'Timing belt 5M-450', 45, 150, 30, 50),
	array('DB-1005', '接近开关 M12 NPN', '近接センサー M12 NPN', 'Proximity switch M12 NPN', 68, 80, 10, 30),
	array('DB-1006', '内六角螺栓 M6×20（100 个装）', '六角穴付ボルト M6×20（100本入）', 'Hex socket screw M6×20 (100 pcs)', 12, 300, 0, 100),
	array('DB-2001', '激光打标机 整机（成品）', 'レーザーマーカー 本体（完成品）', 'Laser marker, complete unit', 38000, 0, 3, 1),
);
foreach ($items as $it) {
	$p = new Product($db);
	if ($p->fetch(0, $it[0]) > 0) continue;
	$p = new Product($db);
	$p->ref = $it[0];
	$p->label = $name($it[1], $it[2], $it[3]);
	$p->description = $name('虚构的演示数据', '架空のデモデータ', 'Invented sample data');
	$p->type = Product::TYPE_PRODUCT;
	$p->status = 1;
	$p->status_buy = 1;
	$p->price = $it[4];
	$p->price_base_type = 'HT';
	$p->tva_tx = 0;
	$p->seuil_stock_alerte = $it[7];
	if ($p->create($admin) <= 0) stop_with('could not create '.$it[0], $p);
	foreach (array(0, 1) as $k) {
		if (!$it[5 + $k]) continue;
		$m = new MouvementStock($db);
		if ($m->_create($admin, $p->id, $houses[$k], $it[5 + $k], 3, $it[4], $name('期初库存', '期首在庫', 'Opening stock'), 'OPENING') <= 0) stop_with('could not book the opening stock of '.$it[0], $m);
	}
}
echo "[zhizhu] sample stock ready\n";
