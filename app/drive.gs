// Vellum 的收件脚本：把手机传来的 PDF 放进你 Drive 的一个文件夹。
// 它只会新增 PDF，不会读、改或删你 Drive 里的任何文件。
var FOLDER = '1K5pBoJYYQhDgHAwktJwBgxdUie8XoUWl';

function doPost(e) {
  try {
    var body = (e && e.postData && e.postData.contents) || '';
    var a = body.indexOf('\n'), b = body.indexOf('\n', a + 1);
    if (a < 1 || b < 0) return say('收到的内容不对');
    var id = body.slice(0, a), name = body.slice(a + 1, b).replace(/[\\\/\x00-\x1f]/g, ' ').slice(0, 150), data = body.slice(b + 1);
    var folder = DriveApp.getFolderById(FOLDER);
    if (id === 'test') return say('OK');
    if (data.slice(0, 5) !== 'JVBER') return say('不是 PDF');
    var lock = LockService.getScriptLock(); lock.waitLock(60000);
    try {
      var seen = CacheService.getScriptCache();
      if (seen.get(id)) return say('OK');                       // 同一份重传，不会放两次
      if (!/\.pdf$/i.test(name)) name += '.pdf';
      var base = name.replace(/\.pdf$/i, ''), n = name, k = 2;
      while (folder.getFilesByName(n).hasNext()) n = base + ' (' + k++ + ').pdf';
      folder.createFile(Utilities.newBlob(Utilities.base64Decode(data), 'application/pdf', n));
      seen.put(id, '1', 21600);
    } finally { lock.releaseLock(); }
    return say('OK');
  } catch (err) { return say('Drive 出错：' + String(err && err.message || err).slice(0, 80)); }
}

function doGet() { return say('OK'); }
function say(t) { return ContentService.createTextOutput('VELLUM ' + t); }

// 只用来授权：在编辑器里按「运行」一次。
function setup() { Logger.log(DriveApp.getFolderById(FOLDER).getName()); }
