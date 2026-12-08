/* xlsx-fill.js: fills a copy of an Excel timesheet template in the browser.
   It edits the worksheet XML inside the .xlsx directly, so the template's formulas,
   formatting, logo and layout are kept. Needs lib/jszip.min.js loaded first.
   Exposes window.TimesheetXlsx.field(bytes, data) and .support(bytes, data). */
(function () {
  var NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  var RNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  var XML_NS = "http://www.w3.org/XML/1998/namespace";
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  function kids(el, name) {
    var out = [];
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1 && n.localName === name) out.push(n);
    return out;
  }
  function colNum(letters) {
    var n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n;
  }
  function parseRef(ref) {
    var m = /^([A-Z]+)(\d+)$/.exec(ref);
    if (!m) throw new Error("Bad cell reference " + ref);
    return { col: colNum(m[1]), row: +m[2] };
  }
  // Excel date serial number (days since 30 Dec 1899) for a calendar date.
  function serial(y, m, d) { return (Date.UTC(y, m, d) - Date.UTC(1899, 11, 30)) / 86400000; }
  function xmlDoc(text) { return new DOMParser().parseFromString(text, "application/xml"); }
  function xmlOut(doc) {
    // The browser may add its own XML declaration; keep just one.
    var body = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, "");
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + body;
  }
  function addChild(parent, name, text) {
    var el = parent.ownerDocument.createElementNS(NS, name);
    el.textContent = text;
    parent.appendChild(el);
    return el;
  }
  // Find the element with this number, or create it in the right place (rows and cells must stay in order).
  function findOrInsert(parent, name, n, numOf) {
    var list = kids(parent, name), before = null;
    for (var i = 0; i < list.length; i++) {
      var k = numOf(list[i]);
      if (k === n) return list[i];
      if (k > n) { before = list[i]; break; }
    }
    var el = parent.ownerDocument.createElementNS(NS, name);
    parent.insertBefore(el, before);
    return el;
  }
  function cellFor(sheetData, ref) {
    var p = parseRef(ref);
    var row = findOrInsert(sheetData, "row", p.row, function (el) { return +el.getAttribute("r"); });
    if (!row.getAttribute("r")) row.setAttribute("r", String(p.row));
    var c = findOrInsert(row, "c", p.col, function (el) { return colNum(/^[A-Z]+/.exec(el.getAttribute("r"))[0]); });
    if (!c.getAttribute("r")) c.setAttribute("r", ref);
    return c;
  }
  function clearValue(c) {
    c.removeAttribute("t");
    kids(c, "v").concat(kids(c, "is")).forEach(function (el) { c.removeChild(el); });
  }
  // Writes a typed value into a cell. formula=true keeps the formula and stores its last result instead.
  function putValue(c, value, formula) {
    if (typeof value === "number" && isFinite(value)) { addChild(c, "v", String(value)); return; }
    var text = value === null || value === undefined ? "" : String(value);
    if (formula) { c.setAttribute("t", typeof value === "number" ? "n" : "str"); addChild(c, "v", text); return; }
    if (text === "") return;
    c.setAttribute("t", "inlineStr");
    var is = addChild(c, "is", "");
    var t = addChild(is, "t", text);
    t.setAttributeNS(XML_NS, "xml:space", "preserve");
  }

  // Opens the template, lets edit() change the sheet, and returns a new .xlsx Blob.
  function openTemplate(bytes, sheetName, edit) {
    var zip;
    return JSZip.loadAsync(bytes).then(function (z) {
      zip = z;
      return Promise.all([zip.file("xl/workbook.xml").async("string"), zip.file("xl/_rels/workbook.xml.rels").async("string")]);
    }).then(function (parts) {
      var wbDoc = xmlDoc(parts[0]), relDoc = xmlDoc(parts[1]);
      var sheets = kids(wbDoc.documentElement, "sheets")[0];
      var sheetEl = kids(sheets, "sheet").filter(function (s) { return s.getAttribute("name") === sheetName; })[0];
      if (!sheetEl) throw new Error("Sheet " + sheetName + " not found in template");
      var rid = sheetEl.getAttribute("r:id");
      var rel = kids(relDoc.documentElement, "Relationship").filter(function (r) { return r.getAttribute("Id") === rid; })[0];
      var target = rel.getAttribute("Target").replace(/^\//, "");
      var path = target.indexOf("xl/") === 0 ? target : "xl/" + target;
      return zip.file(path).async("string").then(function (sheetXml) {
        var sheetDoc = xmlDoc(sheetXml);
        var root = sheetDoc.documentElement;
        var sheetData = kids(root, "sheetData")[0];
        var api = {
          // Constant input: typed value, replaces what was there.
          input: function (ref, value) {
            var c = cellFor(sheetData, ref);
            if (kids(c, "f").length) throw new Error("Refusing to overwrite formula in " + ref);
            clearValue(c);
            putValue(c, value, false);
          },
          // Formula cell: keeps the formula and stores its result, so previews show it before Excel recalculates.
          cached: function (ref, value) {
            var c = cellFor(sheetData, ref);
            if (!kids(c, "f").length) return;
            clearValue(c);
            putValue(c, value, true);
          },
          // Removes the dropdown on a range (the position dropdown in the field template).
          removeValidation: function (sqref) {
            var dvs = kids(root, "dataValidations")[0];
            if (!dvs) return;
            kids(dvs, "dataValidation").forEach(function (dv) { if (dv.getAttribute("sqref") === sqref) dvs.removeChild(dv); });
            var left = kids(dvs, "dataValidation").length;
            dvs.setAttribute("count", String(left));
            if (!left) root.removeChild(dvs);
          }
        };
        edit(api);
        // Ask Excel to recalculate everything when the file opens.
        var calc = kids(wbDoc.documentElement, "calcPr")[0];
        if (calc) calc.setAttribute("fullCalcOnLoad", "1");
        zip.file(path, xmlOut(sheetDoc));
        zip.file("xl/workbook.xml", xmlOut(wbDoc));
        return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", compression: "DEFLATE" });
      });
    });
  }

  function num(v) {
    if (v === null || v === undefined || String(v).trim() === "") return null;
    var n = Number(v);
    return isNaN(n) ? null : n;
  }
  function flag(on) { return on ? 1 : null; }
  var ROW0 = 11, ROWS = 16; // daily rows are 11 to 26 in both templates

  // Boreal PD (field) timesheet.
  // data: { emp, pos, div, year, month (0-11), start (1 or 16), end, rows: [{client, notes, unit, loa, meal, km, type}] }
  // rows[i] is the day start+i of the pay period.
  function field(bytes, d) {
    return openTemplate(bytes, "Timesheet", function (x) {
      x.input("C5", d.emp);
      x.input("C7", d.div);
      x.input("D7", d.pos);
      x.removeValidation("D7:F7");
      x.input("H6", MONTHS[d.month]);
      x.input("J6", d.year);
      x.input("H7", d.start);
      x.cached("J7", serial(d.year, d.month, d.end));
      var totals = { loa: 0, km: 0, Day: 0, DayWorked: 0, Vacation: 0, Unpaid: 0 };
      for (var i = 0; i < ROWS; i++) {
        var r = ROW0 + i, inPeriod = i < d.rows.length, row = d.rows[i] || {};
        x.cached("A" + r, inPeriod ? serial(d.year, d.month, d.start + i) : "");
        if (!inPeriod) continue;
        x.input("B" + r, row.client || null);
        x.input("D" + r, row.notes || null);
        x.input("E" + r, num(row.meal));
        x.input("F" + r, row.unit || null);
        x.input("H" + r, flag(row.loa));
        x.input("I" + r, num(row.km));
        x.input("J" + r, flag(row.type === "Day off"));
        x.input("K" + r, flag(row.type === "Day off worked"));
        x.input("L" + r, flag(row.type === "Vacation/time off"));
        x.input("M" + r, flag(row.type === "Unpaid day taken"));
        if (row.loa) totals.loa++;
        totals.km += num(row.km) || 0;
        if (row.type === "Day off") totals.Day++;
        if (row.type === "Day off worked") totals.DayWorked++;
        if (row.type === "Vacation/time off") totals.Vacation++;
        if (row.type === "Unpaid day taken") totals.Unpaid++;
      }
      x.cached("H27", totals.loa);
      x.cached("I27", totals.km);
      x.cached("J27", totals.Day);
      x.cached("K27", totals.DayWorked);
      x.cached("L27", totals.Vacation);
      x.cached("M27", totals.Unpaid);
    });
  }

  // Gun Loader (support) timesheet.
  // Same data shape as field(). Pay period start is a date cell; the date column blanks days past the period end.
  function support(bytes, d) {
    return openTemplate(bytes, "Timesheet", function (x) {
      x.input("C5", d.emp);
      x.input("C7", d.div);
      x.input("D7", d.pos);
      x.input("H5", serial(d.year, d.month, d.start));
      x.cached("N5", serial(d.year, d.month, d.end));
      var totals = { shop: 0, ot: 0, Day: 0, DayWorked: 0, Vacation: 0, Unpaid: 0 };
      for (var i = 0; i < ROWS; i++) {
        var r = ROW0 + i, day = d.start + i, inPeriod = i < d.rows.length, row = d.rows[i] || {};
        x.cached("A" + r, day <= d.end ? serial(d.year, d.month, day) : "-");
        if (!inPeriod) continue;
        x.input("B" + r, row.desc || null);
        x.input("D" + r, row.notes || null);
        x.input("E" + r, num(row.shop));
        x.input("F" + r, num(row.ot));
        x.input("H" + r, flag(row.type === "Day off"));
        x.input("I" + r, flag(row.type === "Day off worked"));
        x.input("J" + r, flag(row.type === "Vacation/time off"));
        x.input("K" + r, flag(row.type === "Unpaid day taken"));
        totals.shop += num(row.shop) || 0;
        totals.ot += num(row.ot) || 0;
        if (row.type === "Day off") totals.Day++;
        if (row.type === "Day off worked") totals.DayWorked++;
        if (row.type === "Vacation/time off") totals.Vacation++;
        if (row.type === "Unpaid day taken") totals.Unpaid++;
      }
      x.cached("E27", totals.shop);
      x.cached("F27", totals.ot);
      x.cached("H27", totals.Day);
      x.cached("I27", totals.DayWorked);
      x.cached("J27", totals.Vacation);
      x.cached("K27", totals.Unpaid);
    });
  }

  window.TimesheetXlsx = { field: field, support: support };
})();
