// Support staff timesheet settings. Edit once and leave alone.
window.TIMESHEET_CONFIG = {
  // true = page shows a "not in use" notice. Set to false to put it in use.
  PAUSED: false,
  PAUSED_MESSAGE: "The support staff timesheet isn't in use right now. Your manager will let you know when it's back.",

  // Paste the Web app URL of the NEW support staff Google Apps Script here (ends in /exec).
  // This is a separate script from the field timesheet, so the field timesheet is never affected.
  APPS_SCRIPT_URL: "https://script.google.com/macros/s/AKfycbyfDI9KsIhKG0zUgPoI5idlR9lO6_rqp2q1guPYb1tBLyvKRmhZJIpYB2xqV8gCfGuGaw/exec"
};
