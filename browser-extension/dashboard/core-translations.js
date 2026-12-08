const locales = ['id', 'vi', 'th', 'ja', 'ko', 'zh-CN', 'de', 'fr', 'es', 'pt-BR', 'pt-PT'];

// Each row starts with the source message, followed by the locales above.
const messages = `書籤檢測分類工作室|Studio audit markah|Không gian kiểm tra dấu trang|พื้นที่ตรวจสอบบุ๊กมาร์ก|ブックマーク監査スタジオ|북마크 검사 및 정리|书签检测分类工作室|Lesezeichen-Prüfstudio|Atelier de contrôle des favoris|Estudio de auditoría de marcadores|Estúdio de auditoria de favoritos|Estúdio de auditoria de marcadores
待檢查|Perlu ditinjau|Cần kiểm tra|รอตรวจสอบ|要確認|검토 필요|待检查|Zu prüfen|À vérifier|Por revisar|A revisar|A verificar
待整理|Perlu ditata|Cần sắp xếp|รอจัดระเบียบ|整理待ち|정리 필요|待整理|Zu organisieren|À organiser|Por organizar|A organizar|A organizar
分類資料夾|Folder markah|Thư mục dấu trang|โฟลเดอร์บุ๊กมาร์ก|ブックマークフォルダー|북마크 폴더|分类文件夹|Lesezeichenordner|Dossiers de favoris|Carpetas de marcadores|Pastas de favoritos|Pastas de marcadores
檢測書籤|Periksa markah|Kiểm tra dấu trang|ตรวจสอบบุ๊กมาร์ก|ブックマークをチェック|북마크 검사|检测书签|Lesezeichen prüfen|Vérifier les favoris|Comprobar marcadores|Verificar favoritos|Verificar marcadores
快速上手|Panduan singkat|Hướng dẫn nhanh|เริ่มต้นอย่างรวดเร็ว|クイックスタート|빠른 시작|快速入门|Schnelleinstieg|Démarrage rapide|Inicio rápido|Início rápido|Início rápido
背景引擎|Pemeriksaan latar belakang|Kiểm tra nền|การตรวจสอบเบื้องหลัง|バックグラウンドチェック|백그라운드 검사|后台检测|Hintergrundprüfung|Vérification en arrière-plan|Comprobación en segundo plano|Verificação em segundo plano|Verificação em segundo plano
當前瀏覽器書籤 (Chrome Bookmarks)|Markah browser saat ini|Dấu trang trình duyệt hiện tại|บุ๊กมาร์กในเบราว์เซอร์ปัจจุบัน|現在のブラウザーのブックマーク|현재 브라우저 북마크|当前浏览器书签|Aktuelle Browser-Lesezeichen|Favoris actuels du navigateur|Marcadores actuales del navegador|Favoritos atuais do navegador|Marcadores atuais do navegador
資料來源：{source}（共 {total} 筆、{folders} 個資料夾）• IndexedDB 本地資料庫|Sumber: {source} • {total} markah, {folders} folder • Penyimpanan lokal|Nguồn: {source} • {total} dấu trang, {folders} thư mục • Lưu trữ cục bộ|แหล่งข้อมูล: {source} • {total} บุ๊กมาร์กใน {folders} โฟลเดอร์ • พื้นที่จัดเก็บในเครื่อง|ソース: {source} • {total} 件、{folders} フォルダー • ローカル保存|출처: {source} • 북마크 {total}개, 폴더 {folders}개 • 로컬 저장소|数据来源：{source}（共 {total} 条、{folders} 个文件夹）• IndexedDB 本地数据库|Quelle: {source} • {total} Lesezeichen, {folders} Ordner • Lokaler Speicher|Source : {source} • {total} favoris, {folders} dossiers • Stockage local|Origen: {source} • {total} marcadores, {folders} carpetas • Almacenamiento local|Origem: {source} • {total} favoritos, {folders} pastas • Armazenamento local|Origem: {source} • {total} marcadores, {folders} pastas • Armazenamento local
總書籤數|Total markah|Tổng số dấu trang|บุ๊กมาร์กทั้งหมด|ブックマーク総数|총 북마크|书签总数|Lesezeichen insgesamt|Total des favoris|Total de marcadores|Total de favoritos|Total de marcadores
正常有效網站|Tautan aktif|Liên kết hoạt động|ลิงก์ที่ใช้งานได้|有効なリンク|정상 링크|有效链接|Funktionierende Links|Liens valides|Enlaces válidos|Links válidos|Ligações válidas
失效 / 異常數|Tautan bermasalah|Liên kết lỗi hoặc bất thường|ลิงก์เสียหรือผิดปกติ|リンク切れ・異常|끊어지거나 문제가 있는 링크|失效或异常链接|Defekte oder auffällige Links|Liens rompus ou inhabituels|Enlaces rotos o anómalos|Links quebrados ou anômalos|Ligações quebradas ou anómalas
已分類 / 未分類比例|Pengelompokan folder|Phân loại theo thư mục|การจัดหมวดหมู่ตามโฟลเดอร์|フォルダー分類状況|폴더 분류 현황|文件夹分类情况|Ordnerzuordnung|Classement par dossier|Organización por carpetas|Organização em pastas|Organização em pastas
已檢測 {checked} 筆 / 未測 {unchecked} 筆|{checked} diperiksa / {unchecked} belum|Đã kiểm tra {checked} / Chưa kiểm tra {unchecked}|ตรวจสอบแล้ว {checked} / ยังไม่ตรวจสอบ {unchecked}|チェック済み {checked} 件 / 未チェック {unchecked} 件|검사 완료 {checked}개 / 미검사 {unchecked}개|已检测 {checked} 条 / 未检测 {unchecked} 条|{checked} geprüft / {unchecked} ungeprüft|{checked} vérifiés / {unchecked} non vérifiés|{checked} comprobados / {unchecked} sin comprobar|{checked} verificados / {unchecked} não verificados|{checked} verificados / {unchecked} por verificar
存活率 {rate}%|{rate}% aktif|{rate}% hoạt động|ใช้งานได้ {rate}%|有効率 {rate}%|정상 링크 비율 {rate}%|有效率 {rate}%|{rate}% funktionieren|{rate}% valides|{rate}% válidos|{rate}% válidos|{rate}% válidas
防護阻擋待確認：{count} 筆|Diblokir, perlu ditinjau: {count}|Bị chặn, cần xác minh: {count}|ถูกบล็อก รอตรวจสอบ: {count}|アクセス制限・要確認: {count} 件|차단되어 검토 필요: {count}개|防护拦截待确认：{count} 条|Blockiert und zu prüfen: {count}|Bloqués et à vérifier : {count}|Bloqueados y pendientes de revisión: {count}|Bloqueados e a revisar: {count}|Bloqueadas e a verificar: {count}
已放入分類資料夾 {classified} / 未分類 {unclassified}|{classified} dalam folder / {unclassified} belum ditata|Trong thư mục {classified} / Chưa phân loại {unclassified}|อยู่ในโฟลเดอร์ {classified} / ยังไม่จัดหมวดหมู่ {unclassified}|フォルダー内 {classified} 件 / 未分類 {unclassified} 件|폴더에 분류됨 {classified}개 / 미분류 {unclassified}개|已放入文件夹 {classified} 条 / 未分类 {unclassified} 条|{classified} in Ordnern / {unclassified} ohne Ordner|{classified} dans des dossiers / {unclassified} non classés|{classified} en carpetas / {unclassified} sin clasificar|{classified} em pastas / {unclassified} sem pasta|{classified} em pastas / {unclassified} por classificar
即時搜尋標題、網址、300 字摘要、資料夾、標籤或備註...|Cari judul, URL, ringkasan, folder, tag, atau catatan…|Tìm tiêu đề, URL, tóm tắt, thư mục, thẻ hoặc ghi chú…|ค้นหาชื่อ URL สรุป โฟลเดอร์ แท็ก หรือโน้ต…|タイトル、URL、要約、フォルダー、タグ、メモを検索…|제목, 주소, 요약, 폴더, 태그 또는 메모 검색…|搜索标题、网址、摘要、文件夹、标签或备注…|Titel, URLs, Zusammenfassungen, Ordner, Schlagwörter oder Notizen suchen…|Rechercher titres, URL, résumés, dossiers, étiquettes ou notes…|Buscar títulos, URL, resúmenes, carpetas, etiquetas o notas…|Buscar títulos, URLs, resumos, pastas, etiquetas ou notas…|Pesquisar títulos, URLs, resumos, pastas, etiquetas ou notas…
全部狀態|Semua status|Mọi trạng thái|ทุกสถานะ|すべての状態|모든 상태|全部状态|Alle Status|Tous les états|Todos los estados|Todos os status|Todos os estados
全部建議分類|Semua kategori saran|Mọi danh mục đề xuất|ทุกหมวดหมู่ที่แนะนำ|すべての分類候補|모든 추천 분류|全部建议分类|Alle vorgeschlagenen Kategorien|Toutes les catégories suggérées|Todas las categorías sugeridas|Todas as categorias sugeridas|Todas as categorias sugeridas
全部資料夾分類|Semua folder|Mọi thư mục|ทุกโฟลเดอร์|すべてのフォルダー|모든 폴더|全部文件夹|Alle Ordner|Tous les dossiers|Todas las carpetas|Todas as pastas|Todas as pastas
全部標籤|Semua tag|Mọi thẻ|ทุกแท็ก|すべてのタグ|모든 태그|全部标签|Alle Schlagwörter|Toutes les étiquettes|Todas las etiquetas|Todas as etiquetas|Todas as etiquetas
勾選全部篩選結果|Pilih semua hasil|Chọn tất cả kết quả|เลือกผลลัพธ์ทั้งหมด|検索結果をすべて選択|검색 결과 모두 선택|选中全部筛选结果|Alle Ergebnisse auswählen|Sélectionner tous les résultats|Seleccionar todos los resultados|Selecionar todos os resultados|Selecionar todos os resultados
重設|Setel ulang|Đặt lại|รีเซ็ต|リセット|초기화|重置|Zurücksetzen|Réinitialiser|Restablecer|Redefinir|Repor
欄位|Kolom|Cột|คอลัมน์|列|열|列|Spalten|Colonnes|Columnas|Colunas|Colunas
資料夾分類|Folder|Thư mục|โฟลเดอร์|フォルダー|폴더|文件夹|Ordner|Dossier|Carpeta|Pasta|Pasta
書籤標題 / 網址 / 摘要|Judul markah / URL / Ringkasan|Tiêu đề dấu trang / URL / Tóm tắt|ชื่อบุ๊กมาร์ก / URL / สรุป|ブックマーク名 / URL / 要約|북마크 제목 / 주소 / 요약|书签标题 / 网址 / 摘要|Lesezeichentitel / URL / Zusammenfassung|Titre du favori / URL / Résumé|Título del marcador / URL / Resumen|Título do favorito / URL / Resumo|Título do marcador / URL / Resumo
標籤|Tag|Thẻ|แท็ก|タグ|태그|标签|Schlagwörter|Étiquettes|Etiquetas|Etiquetas|Etiquetas
檢測狀態|Status pemeriksaan|Trạng thái kiểm tra|สถานะการตรวจสอบ|チェック状態|검사 상태|检测状态|Prüfstatus|État de vérification|Estado de comprobación|Status da verificação|Estado da verificação
操作|Tindakan|Thao tác|การดำเนินการ|操作|작업|操作|Aktionen|Actions|Acciones|Ações|Ações
開啟網站|Buka situs|Mở trang web|เปิดเว็บไซต์|サイトを開く|사이트 열기|打开网站|Website öffnen|Ouvrir le site|Abrir sitio web|Abrir site|Abrir site
重新檢測|Periksa ulang|Kiểm tra lại|ตรวจสอบอีกครั้ง|再チェック|다시 검사|重新检测|Erneut prüfen|Vérifier à nouveau|Volver a comprobar|Verificar novamente|Verificar novamente
正常有效|Aktif|Hoạt động|ใช้งานได้|有効|정상|正常有效|Funktioniert|Valide|Válido|Válido|Válida
連線逾時|Waktu koneksi habis|Hết thời gian kết nối|หมดเวลาการเชื่อมต่อ|接続タイムアウト|연결 시간 초과|连接超时|Zeitüberschreitung|Délai de connexion dépassé|Tiempo de conexión agotado|Tempo de conexão esgotado|Tempo de ligação esgotado
尚未檢測|Belum diperiksa|Chưa kiểm tra|ยังไม่ตรวจสอบ|未チェック|미검사|尚未检测|Ungeprüft|Non vérifié|Sin comprobar|Não verificado|Por verificar
就緒|Siap|Sẵn sàng|พร้อม|準備完了|준비됨|就绪|Bereit|Prêt|Listo|Pronto|Pronto
已完成|Selesai|Đã hoàn tất|เสร็จแล้ว|完了|완료|已完成|Abgeschlossen|Terminé|Completado|Concluído|Concluído
檢測中|Sedang memeriksa|Đang kiểm tra|กำลังตรวจสอบ|チェック中|검사 중|检测中|Wird geprüft|Vérification en cours|Comprobando|Verificando|A verificar
已暫停|Dijeda|Đã tạm dừng|หยุดชั่วคราว|一時停止中|일시 중지됨|已暂停|Pausiert|En pause|En pausa|Pausado|Em pausa
開始檢測|Mulai pemeriksaan|Bắt đầu kiểm tra|เริ่มตรวจสอบ|チェック開始|검사 시작|开始检测|Prüfung starten|Lancer la vérification|Iniciar comprobación|Iniciar verificação|Iniciar verificação
所有書籤檢測已完成|Semua markah sudah diperiksa.|Đã kiểm tra xong tất cả dấu trang.|ตรวจสอบบุ๊กมาร์กทั้งหมดแล้ว|すべてのブックマークのチェックが完了しました。|모든 북마크 검사가 완료되었습니다.|所有书签检测已完成|Alle Lesezeichen wurden geprüft.|Tous les favoris ont été vérifiés.|Se han comprobado todos los marcadores.|Todos os favoritos foram verificados.|Todos os marcadores foram verificados.`;

const statusMessages = `全部失效 / 異常|Semua tautan bermasalah|Mọi liên kết lỗi hoặc bất thường|ลิงก์เสียหรือผิดปกติทั้งหมด|すべてのリンク切れ・異常|문제가 있는 모든 링크|全部失效或异常|Alle defekten oder auffälligen Links|Tous les liens rompus ou inhabituels|Todos los enlaces rotos o anómalos|Todos os links quebrados ou anômalos|Todas as ligações quebradas ou anómalas
頁面不存在 (404)|Halaman tidak ditemukan (404)|Không tìm thấy trang (404)|ไม่พบหน้า (404)|ページが見つかりません (404)|페이지를 찾을 수 없음 (404)|页面不存在 (404)|Seite nicht gefunden (404)|Page introuvable (404)|Página no encontrada (404)|Página não encontrada (404)|Página não encontrada (404)
無法連線|Tidak dapat terhubung|Không thể kết nối|เชื่อมต่อไม่ได้|接続できません|연결할 수 없음|无法连接|Nicht erreichbar|Inaccessible|Inaccesible|Inacessível|Inacessível
安全憑證異常|Kesalahan sertifikat|Lỗi chứng chỉ|ใบรับรองผิดพลาด|証明書エラー|인증서 오류|安全证书异常|Zertifikatsfehler|Erreur de certificat|Error de certificado|Erro de certificado|Erro de certificado
網域停泊／待售|Domain parkir atau dijual|Tên miền giữ chỗ hoặc đang bán|โดเมนพักไว้หรือประกาศขาย|パーク済み・売出中のドメイン|파킹 또는 판매 중인 도메인|域名停放或待售|Geparkte oder zum Verkauf stehende Domain|Domaine parqué ou à vendre|Dominio aparcado o en venta|Domínio estacionado ou à venda|Domínio estacionado ou à venda
網站已易主／轉址|Situs berganti pemilik atau dialihkan|Trang đổi chủ hoặc chuyển hướng|เว็บไซต์เปลี่ยนเจ้าของหรือเปลี่ยนเส้นทาง|所有者変更・リダイレクト|사이트 소유권 변경 또는 리디렉션|网站易主或重定向|Inhaberwechsel oder Weiterleitung|Changement de propriétaire ou redirection|Cambio de propietario o redirección|Mudança de proprietário ou redirecionamento|Mudança de proprietário ou redirecionamento
防護阻擋（待確認）|Diblokir (perlu ditinjau)|Bị chặn (cần xác minh)|ถูกบล็อก (รอตรวจสอบ)|アクセス制限（要確認）|차단됨 (검토 필요)|防护拦截（待确认）|Blockiert (zu prüfen)|Bloqué (à vérifier)|Bloqueado (por revisar)|Bloqueado (a revisar)|Bloqueado (a verificar)
已載入 {total} 筆書籤，隨時可開始檢測|{total} markah dimuat. Siap diperiksa.|Đã tải {total} dấu trang. Có thể bắt đầu kiểm tra.|โหลดบุ๊กมาร์ก {total} รายการ พร้อมตรวจสอบ|{total} 件を読み込みました。チェックを開始できます。|북마크 {total}개를 불러왔습니다. 검사를 시작할 수 있습니다.|已加载 {total} 条书签，可开始检测|{total} Lesezeichen geladen. Bereit zur Prüfung.|{total} favoris chargés. La vérification peut commencer.|Se han cargado {total} marcadores. Listos para comprobar.|{total} favoritos carregados. Tudo pronto para verificar.|{total} marcadores carregados. Prontos a verificar.`;

const navigationMessages = `首頁|Beranda|Trang chủ|หน้าแรก|ホーム|홈|首页|Startseite|Accueil|Inicio|Início|Início
詳細資料|Detail|Chi tiết|รายละเอียด|詳細|상세 정보|详细信息|Details|Détails|Detalles|Detalhes|Detalhes`;

export const coreTranslations = Object.fromEntries([messages, statusMessages, navigationMessages].join('\n').split('\n').map((row) => {
  const [source, ...translations] = row.split('|');
  return [source, Object.fromEntries(locales.map((locale, index) => [locale, translations[index]]))];
}));
