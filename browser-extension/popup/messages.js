import { translate } from '../dashboard/ui-messages.js';

const languages = ['en', 'id', 'vi', 'th', 'ja', 'ko', 'zh-CN', 'de', 'fr', 'es', 'pt-BR'];
const rows = `開啟工作台|Open workspace|Buka ruang kerja|Mở không gian làm việc|เปิดพื้นที่ทำงาน|ワークスペースを開く|작업 공간 열기|打开工作台|Arbeitsbereich öffnen|Ouvrir l’espace de travail|Abrir espacio de trabajo|Abrir área de trabalho
正在讀取分頁…|Reading current tab…|Membaca tab…|Đang đọc thẻ…|กำลังอ่านแท็บ…|タブを読み込み中…|탭을 읽는 중…|正在读取标签页…|Tab wird gelesen…|Lecture de l’onglet…|Leyendo pestaña…|Lendo aba…
此瀏覽器系統頁面無法加入書籤。|This browser page cannot be bookmarked.|Halaman sistem ini tidak bisa dimarkahi.|Không thể đánh dấu trang hệ thống này.|เพิ่มบุ๊กมาร์กหน้าระบบนี้ไม่ได้|このシステムページはブックマークできません。|이 시스템 페이지는 북마크할 수 없습니다.|此浏览器系统页面无法添加书签。|Diese Browserseite kann nicht gespeichert werden.|Cette page système ne peut pas être ajoutée aux favoris.|No se puede guardar esta página del navegador.|Não é possível guardar esta página do navegador.
當前分頁|Current tab|Tab saat ini|Thẻ hiện tại|แท็บปัจจุบัน|現在のタブ|현재 탭|当前标签页|Aktueller Tab|Onglet actuel|Pestaña actual|Página atual
已收藏於瀏覽器|Saved in browser|Tersimpan di browser|Đã lưu trong trình duyệt|บันทึกในเบราว์เซอร์แล้ว|保存済み|브라우저에 저장됨|已收藏到浏览器|Im Browser gespeichert|Enregistré dans le navigateur|Guardado en el navegador|Guardado no navegador
尚未加入書籤|Not bookmarked|Belum dimarkahi|Chưa đánh dấu|ยังไม่มีบุ๊กมาร์ก|未保存|북마크 없음|尚未添加书签|Noch nicht gespeichert|Favori non enregistré|Marcador sin guardar|Ainda não guardado
此網址有 {count} 筆書籤|{count} bookmarks for this URL|{count} markah untuk URL ini|{count} dấu trang cho URL này|มี {count} บุ๊กมาร์กสำหรับ URL นี้|この URL に {count} 件のブックマーク|이 주소의 북마크 {count}개|此网址有 {count} 条书签|{count} Lesezeichen für diese URL|{count} favoris pour cette URL|{count} marcadores para esta URL|{count} marcadores para este URL
書籤標題|Bookmark title|Judul markah|Tiêu đề dấu trang|ชื่อบุ๊กมาร์ก|ブックマーク名|북마크 제목|书签标题|Lesezeichentitel|Titre du favori|Título del marcador|Título do marcador
瀏覽器資料夾（實際位置）|Browser folder|Folder browser|Thư mục trình duyệt|โฟลเดอร์เบราว์เซอร์|ブラウザーのフォルダー|브라우저 폴더|浏览器文件夹（实际位置）|Browserordner|Dossier du navigateur|Carpeta del navegador|Pasta do navegador
建議資料夾：{path}|Suggested folder: {path}|Folder saran: {path}|Thư mục đề xuất: {path}|โฟลเดอร์ที่แนะนำ: {path}|フォルダー候補: {path}|추천 폴더: {path}|推荐文件夹：{path}|Vorgeschlagener Ordner: {path}|Dossier suggéré : {path}|Carpeta sugerida: {path}|Pasta sugerida: {path}
依內容補標籤|Suggest tags|Sarankan tag|Đề xuất thẻ|แนะนำแท็ก|タグを提案|태그 추천|根据内容补充标签|Schlagwörter vorschlagen|Suggérer des étiquettes|Sugerir etiquetas|Sugerir etiquetas
輸入後按 Enter|Type and press Enter|Ketik lalu tekan Enter|Nhập rồi nhấn Enter|พิมพ์แล้วกด Enter|入力して Enter|입력 후 Enter|输入后按 Enter|Eingeben und Enter drücken|Saisir puis appuyer sur Entrée|Escribe y pulsa Intro|Digite e pressione Enter
備註|Notes|Catatan|Ghi chú|โน้ต|メモ|메모|备注|Notizen|Notes|Notas|Notas
儲存後檢測網址與擷取摘要|Check the link and extract a summary after saving|Periksa tautan dan ambil ringkasan setelah menyimpan|Kiểm tra liên kết và trích tóm tắt sau khi lưu|ตรวจสอบลิงก์และดึงสรุปหลังบันทึก|保存後にリンクを確認して要約を取得|저장 후 링크 검사 및 요약 추출|保存后检测网址并提取摘要|Nach dem Speichern Link prüfen und Zusammenfassung erfassen|Après l’enregistrement, vérifier le lien et extraire un résumé|Comprobar el enlace y extraer un resumen al guardar|Verificar a ligação e extrair um resumo após guardar
僅從工作台移除此筆資料？|Remove this record from the workspace?|Hapus entri ini dari ruang kerja?|Xóa mục này khỏi không gian làm việc?|นำรายการนี้ออกจากพื้นที่ทำงานหรือไม่|この記録をワークスペースから削除しますか？|작업 공간에서 이 기록을 삭제할까요?|仅从工作台移除此记录？|Diesen Eintrag aus dem Arbeitsbereich entfernen?|Retirer cette entrée de l’espace de travail ?|¿Quitar este registro del espacio de trabajo?|Remover este registo da área de trabalho?
移出工作台|Remove from workspace|Hapus dari ruang kerja|Xóa khỏi không gian làm việc|นำออกจากพื้นที่ทำงาน|ワークスペースから削除|작업 공간에서 제거|移出工作台|Aus Arbeitsbereich entfernen|Retirer de l’espace de travail|Quitar del espacio de trabajo|Remover da área de trabalho
永久刪除這筆瀏覽器書籤及對應工作台記錄？|Permanently delete this browser bookmark and its workspace record?|Hapus permanen markah dan entri ruang kerja?|Xóa vĩnh viễn dấu trang và mục tương ứng?|ลบบุ๊กมาร์กและรายการที่ตรงกันอย่างถาวรหรือไม่|ブックマークと対応する記録を完全に削除しますか？|북마크와 작업 공간 기록을 영구 삭제할까요?|永久删除此浏览器书签及对应工作台记录？|Lesezeichen und zugehörigen Eintrag dauerhaft löschen?|Supprimer définitivement ce favori et son entrée ?|¿Eliminar este marcador y su registro de forma permanente?|Eliminar permanentemente este marcador e o registo associado?
刪除書籤|Delete bookmark|Hapus markah|Xóa dấu trang|ลบบุ๊กมาร์ก|ブックマークを削除|북마크 삭제|删除书签|Lesezeichen löschen|Supprimer le favori|Eliminar marcador|Eliminar marcador
立即重測|Recheck now|Periksa ulang|Kiểm tra lại ngay|ตรวจซ้ำตอนนี้|今すぐ再確認|지금 다시 검사|立即重测|Jetzt erneut prüfen|Vérifier à nouveau|Comprobar de nuevo|Verificar novamente
儲存變更|Save changes|Simpan perubahan|Lưu thay đổi|บันทึกการเปลี่ยนแปลง|変更を保存|변경 저장|保存更改|Änderungen speichern|Enregistrer|Guardar cambios|Guardar alterações
加入書籤|Add bookmark|Tambahkan markah|Thêm dấu trang|เพิ่มบุ๊กมาร์ก|ブックマークを追加|북마크 추가|添加书签|Lesezeichen hinzufügen|Ajouter un favori|Añadir marcador|Adicionar marcador
書籤已儲存|Bookmark saved|Markah disimpan|Đã lưu dấu trang|บันทึกบุ๊กมาร์กแล้ว|ブックマークを保存しました|북마크를 저장했습니다|书签已保存|Lesezeichen gespeichert|Favori enregistré|Marcador guardado|Marcador guardado
已加入檢測佇列|Check queued|Pemeriksaan masuk antrean|Đã đưa vào hàng chờ|เพิ่มในคิวตรวจสอบแล้ว|確認キューに追加しました|검사 대기열에 추가했습니다|已加入检测队列|Prüfung eingeplant|Vérification en attente|Comprobación en cola|Verificação em fila
已移除書籤|Bookmark deleted|Markah dihapus|Đã xóa dấu trang|ลบบุ๊กมาร์กแล้ว|ブックマークを削除しました|북마크를 삭제했습니다|已删除书签|Lesezeichen gelöscht|Favori supprimé|Marcador eliminado|Marcador eliminado
已從工作台移除|Removed from workspace|Dihapus dari ruang kerja|Đã xóa khỏi không gian làm việc|นำออกจากพื้นที่ทำงานแล้ว|ワークスペースから削除しました|작업 공간에서 제거했습니다|已从工作台移除|Aus Arbeitsbereich entfernt|Retiré de l’espace de travail|Quitado del espacio de trabajo|Removido da área de trabalho
已加入標籤建議，儲存後生效|Suggested tags added. Save to apply.|Tag saran ditambahkan. Simpan untuk menerapkan.|Đã thêm thẻ đề xuất. Hãy lưu để áp dụng.|เพิ่มแท็กที่แนะนำแล้ว บันทึกเพื่อใช้|タグ候補を追加しました。保存すると適用されます。|추천 태그를 추가했습니다. 저장해 적용하세요.|已添加建议标签，保存后生效。|Vorgeschlagene Schlagwörter hinzugefügt. Zum Anwenden speichern.|Étiquettes suggérées ajoutées. Enregistrez pour appliquer.|Etiquetas sugeridas añadidas. Guarda para aplicar.|Etiquetas sugeridas adicionadas. Guarde para aplicar.
沒有新標籤建議|No new tag suggestions|Tidak ada saran tag baru|Không có thẻ đề xuất mới|ไม่มีแท็กแนะนำใหม่|新しいタグ候補はありません|새 태그 추천이 없습니다|没有新的标签建议|Keine neuen Schlagwortvorschläge|Aucune nouvelle étiquette suggérée|No hay nuevas etiquetas sugeridas|Sem novas etiquetas sugeridas
無法開啟工作台|Could not open workspace|Tidak dapat membuka ruang kerja|Không thể mở không gian làm việc|เปิดพื้นที่ทำงานไม่ได้|ワークスペースを開けません|작업 공간을 열 수 없습니다|无法打开工作台|Arbeitsbereich konnte nicht geöffnet werden|Impossible d’ouvrir l’espace de travail|No se pudo abrir el espacio de trabajo|Não foi possível abrir a área de trabalho
操作失敗|Action failed|Tindakan gagal|Thao tác thất bại|ดำเนินการไม่สำเร็จ|操作に失敗しました|작업에 실패했습니다|操作失败|Aktion fehlgeschlagen|Échec de l’action|Error en la operación|Falha na operação
色彩主題|Color theme|Tema warna|Giao diện màu|ธีมสี|カラーテーマ|색상 테마|配色主题|Farbdesign|Thème de couleur|Tema de color|Tema de cor
取消|Cancel|Batal|Hủy|ยกเลิก|キャンセル|취소|取消|Abbrechen|Annuler|Cancelar|Cancelar
確認|Confirm|Konfirmasi|Xác nhận|ยืนยัน|確認|확인|确认|Bestätigen|Confirmer|Confirmar|Confirmar`;
const messages = new Map(rows.split('\n').map((row) => {
  const [source, ...translations] = row.split('|');
  return [source, translations];
}));

export function popupMessage(locale, source, values = {}) {
  const index = languages.indexOf(locale === 'pt-PT' ? 'pt-BR' : locale);
  const text = messages.get(source)?.[index];
  return text ? text.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token)
    : translate(locale, source, values);
}
