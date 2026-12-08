/* pdf-make.js: builds a one-page PDF timesheet laid out like the Excel timesheet.
   Needs lib/pdf-lib.min.js loaded first (window.PDFLib).
   Exposes window.TimesheetPdf.field(data, logoBytes) and .support(data, logoBytes); each returns a PDF Blob.
   data has the same shape the Excel export uses. */
(function () {
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var TYPES = ["Day off", "Day off worked", "Vacation/time off", "Unpaid day taken"];

  // The standard PDF fonts only cover basic Western characters; swap anything else so the PDF never fails.
  function clean(v) {
    v = v === null || v === undefined ? "" : String(v);
    return v.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[—]/g, "-")
      .replace(/[^\x20-\x7e\xa0-\xff–]/g, "?");
  }
  function num(v) { if (v === null || v === undefined || String(v).trim() === "") return null; var n = Number(v); return isNaN(n) ? null : n; }
  function fmt(n) { return n === null ? "" : String(Math.round(n * 100) / 100); }

  function build(d, logoBytes, spec) {
    var L = PDFLib, navy = L.rgb(0, 0.063, 0.212), gold = L.rgb(0.882, 0.604, 0.067), grey = L.rgb(0.36, 0.4, 0.47),
      line = L.rgb(0.75, 0.78, 0.82), shade = L.rgb(0.95, 0.96, 0.97);
    var doc, page, font, bold;
    return L.PDFDocument.create().then(function (x) {
      doc = x;
      doc.setTitle(spec.title + " - " + clean(d.emp));
      return Promise.all([doc.embedFont(L.StandardFonts.Helvetica), doc.embedFont(L.StandardFonts.HelveticaBold),
        logoBytes ? doc.embedPng(logoBytes).catch(function () { return null; }) : null]);
    }).then(function (r) {
      font = r[0]; bold = r[1];
      var logo = r[2];
      page = doc.addPage([792, 612]); // US Letter, landscape
      var W = 792, H = 612, M = 32;
      function text(s, x, y, size, f, color) { page.drawText(clean(s), { x: x, y: y, size: size, font: f || font, color: color || navy }); }
      // Shrinks text to fit its cell so long client names don't spill over.
      function fit(s, f, size, w) { s = clean(s); while (size > 5 && f.widthOfTextAtSize(s, size) > w) size -= 0.5; while (s && f.widthOfTextAtSize(s, size) > w) s = s.slice(0, -1); return { s: s, size: size }; }
      function cell(s, x, y, w, size, f, align) {
        var t = fit(s, f || font, size, w - 6), tw = (f || font).widthOfTextAtSize(t.s, t.size);
        var tx = align === "c" ? x + (w - tw) / 2 : x + 3;
        page.drawText(t.s, { x: tx, y: y, size: t.size, font: f || font, color: navy });
      }

      // Header
      var top = H - M;
      if (logo) { var lh = 58, lw = logo.width * lh / logo.height; page.drawImage(logo, { x: M, y: top - lh, width: lw, height: lh }); }
      text("BOREAL E-LINE PUMPDOWN DIVISION", 300, top - 20, 15, bold);
      text(spec.title, 300, top - 38, 12, font);
      page.drawRectangle({ x: 300, y: top - 46, width: 220, height: 2, color: gold });

      var hy = top - 92;
      function field(label, value, x, w) {
        text(label, x, hy + 16, 8, bold, grey);
        page.drawRectangle({ x: x, y: hy - 5, width: w, height: 18, borderColor: line, borderWidth: 1 });
        cell(value, x, hy, w, 11, bold);
      }
      var period = MONTHS[d.month] + " " + d.start + " - " + d.end + ", " + d.year;
      field("EMPLOYEE NAME", d.emp, M, 230);
      field("POSITION", d.pos, M + 240, 150);
      field("DIVISION", d.div, M + 400, 110);
      field("PAY PERIOD", period, M + 520, W - 2 * M - 520);

      // Table
      var cols = spec.cols, tableW = W - 2 * M, fixed = 0, flex = 0;
      cols.forEach(function (c) { if (c.w) fixed += c.w; else flex += c.flex; });
      var x0 = M;
      cols.forEach(function (c) { c.x = x0; c.ww = c.w || (tableW - fixed) * c.flex / flex; x0 += c.ww; });
      var rowH = 21, headH = 28, ty = hy - 30;
      page.drawRectangle({ x: M, y: ty - headH, width: tableW, height: headH, color: navy });
      cols.forEach(function (c) {
        var parts = c.head.split("\n");
        parts.forEach(function (p, i) {
          var t = fit(p, bold, 8, c.ww - 4), tw = bold.widthOfTextAtSize(t.s, t.size);
          page.drawText(t.s, { x: c.x + (c.ww - tw) / 2, y: ty - (parts.length === 1 ? 17 : 12 + i * 9), size: t.size, font: bold, color: L.rgb(1, 1, 1) });
        });
      });
      var y = ty - headH, totals = {};
      cols.forEach(function (c) { if (c.total) totals[c.key] = 0; });
      // Shade weekends first, so the row lines drawn afterwards stay visible.
      for (var j = 0; j < d.rows.length; j++) {
        var wd = new Date(d.year, d.month, d.start + j).getDay();
        if (wd === 0 || wd === 6) page.drawRectangle({ x: M, y: y - (j + 1) * rowH, width: tableW, height: rowH, color: shade });
      }
      for (var i = 0; i < d.rows.length; i++) {
        var row = d.rows[i], date = new Date(d.year, d.month, d.start + i);
        y -= rowH;
        cols.forEach(function (c) {
          var v = c.get(row, date);
          if (c.total && v !== "" && v !== null) totals[c.key] += Number(v) || 0;
          cell(v === null ? "" : String(v), c.x, y + 7, c.ww, 9, c.bold ? bold : font, c.align);
        });
        page.drawLine({ start: { x: M, y: y }, end: { x: M + tableW, y: y }, thickness: 0.6, color: line });
      }
      // Totals row
      y -= rowH;
      page.drawRectangle({ x: M, y: y, width: tableW, height: rowH, color: L.rgb(0.99, 0.95, 0.86) });
      page.drawLine({ start: { x: M, y: y + rowH }, end: { x: M + tableW, y: y + rowH }, thickness: 1, color: navy });
      cell("TOTALS", cols[0].x, y + 7, cols[0].ww + cols[1].ww, 9, bold);
      cols.forEach(function (c) { if (c.total) cell(fmt(totals[c.key]), c.x, y + 7, c.ww, 9, bold, "c"); });
      // Grid lines
      var tableTop = ty, tableBottom = y;
      page.drawRectangle({ x: M, y: tableBottom, width: tableW, height: tableTop - tableBottom, borderColor: navy, borderWidth: 1 });
      cols.forEach(function (c, k) { if (k) page.drawLine({ start: { x: c.x, y: tableTop - headH }, end: { x: c.x, y: tableBottom }, thickness: 0.6, color: line }); });

      // Footer
      text("Manager's approval:", M, 40, 9, bold, grey);
      page.drawLine({ start: { x: M + 95, y: 38 }, end: { x: M + 330, y: 38 }, thickness: 0.8, color: navy });
      text("Made with the Boreal timesheet app", W - M - 160, 40, 8, font, grey);
      return doc.save();
    }).then(function (bytes) { return new Blob([bytes], { type: "application/pdf" }); });
  }

  function dateCol() { return { head: "Date", w: 62, bold: true, get: function (r, dt) { return WD[dt.getDay()] + " " + dt.getDate(); } }; }
  function typeCols() {
    return TYPES.map(function (t, i) {
      return { key: "t" + i, head: ["Day\noff", "Day off\nworked", "Vacation", "Unpaid\nday"][i], w: 48, align: "c", total: true,
        get: function (r) { return r.type === t ? 1 : ""; } };
    });
  }

  function field(d, logo) {
    return build(d, logo, {
      title: "STAFF TIMESHEET",
      cols: [dateCol(),
        { head: "Customer name / Description", flex: 3, get: function (r) { return r.client; } },
        { head: "Notes/LSD", flex: 2.4, get: function (r) { return r.notes; } },
        { head: "Unit #", w: 50, align: "c", get: function (r) { return r.unit; } },
        { key: "loa", head: "LOA", w: 36, align: "c", total: true, get: function (r) { return r.loa ? 1 : ""; } },
        { key: "meal", head: "Meal\nhours", w: 46, align: "c", total: true, get: function (r) { return fmt(num(r.meal)); } },
        { key: "km", head: "Personal\nkm", w: 52, align: "c", total: true, get: function (r) { return fmt(num(r.km)); } }
      ].concat(typeCols())
    });
  }
  function support(d, logo) {
    return build(d, logo, {
      title: "GUN LOADING / SUPPORT STAFF TIMESHEET",
      cols: [dateCol(),
        { head: "Daily description", flex: 3, get: function (r) { return r.desc; } },
        { head: "Notes", flex: 2.6, get: function (r) { return r.notes; } },
        { key: "shop", head: "Shop\nhours", w: 52, align: "c", total: true, get: function (r) { return fmt(num(r.shop)); } },
        { key: "ot", head: "Overtime\nhours", w: 56, align: "c", total: true, get: function (r) { return fmt(num(r.ot)); } }
      ].concat(typeCols())
    });
  }
  window.TimesheetPdf = { field: field, support: support };
})();
