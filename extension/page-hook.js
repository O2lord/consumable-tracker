// Runs INSIDE the staff portal page (manifest "world": "MAIN"), before the portal's own code starts.
//
// The portal is a Flutter web app that paints onto a canvas, so there is no page text to read without
// switching on Flutter's accessibility layer, and that layer breaks the portal's icon buttons. So this
// script never touches the screen. It listens to the portal's own lab-test data instead: when the portal
// loads an investigation (alone or in the lab queue), a copy of the response is read here, and ONLY
// these fields are kept:
//
//   id, investigation_number, patient_mrn, lab_test_name, payment_status, status,
//   destination_name, invoice_number, patient_user_id (the join key to the patient below), patient_name (a
//   fallback for the name), inpatient_id (the admission; used only to find other tests of the same
//   admission that can share a bottle), whether outpatient_id is filled in, and how far the
//   work has got: when it was started / prepared / verified / completed and the names of the staff who did
//   each step (started_by_name, prepared_by_name, verified_by_name), and the specimen type ("Blood"), which the
//   portal only sets once the test is started and the collection register shows.
//
// From the patient response the portal loads when an investigation is opened
// (GET /api/v1/staff/patients/<id>, never the patient search list) ONLY these are kept, for the issue and
// collection registers: id, full_name, sex, phone, active_admission.ward_name, active_admission.bed_name, and the
// patient's AGE, which is computed right here from date_of_birth so the date of birth itself is dropped and never
// leaves this file. Dropped and never kept: wallet and account balances, the virtual account number, next of kin
// (name, relationship, phone), notification settings, registration, referral and scheme details, the rest of
// active_admission (oxygen, charges, invoices, admitted_at...) and everything else.
//
// The clinical summary, the diagnosis and anything that looks like a result are dropped right here
// and never leave this file. The specimen TYPE ("Blood") is kept: it is a sample type, not a result. Nothing is changed in what the portal sends or receives: responses are cloned
// or observed, never altered, and every step is wrapped so a failure here cannot break the portal.
//
// What is kept is handed to content.js (which runs in the extension's own isolated world) with
// window.postMessage. content.js asks for it with a "ping", so it does not matter which script started
// first.

(() => {
  "use strict";
  if (window.__consumablesTrackerHook) return;
  window.__consumablesTrackerHook = true;

  const API_RE = /\/api\//i; // only the portal's API calls are looked at
  const PARSE_RE = /lab-test|investigation/i; // only these responses are read; others are just counted
  // One patient, by id: /api/v1/staff/patients/:id. It must END in the id, so the patient search list
  // (/api/v1/staff/patients) and anything below a patient (/patients/:id/wallet...) are never read.
  const PATIENT_RE = /\/api\/v1\/staff\/patients\/:(id|n)$/i;
  const MAX_ROWS = 500;
  const MAX_PATIENTS = 50;
  const MAX_SEEN = 15;
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

  const store = new Map(); // investigation id -> the kept fields
  const patients = new Map(); // patient id -> the kept patient fields (allowlist only, see the top of this file)
  const seen = []; // [{ path, rows }] shapes of the API calls seen, for diagnosing; no values

  const str = (v) => (v === null || v === undefined ? "" : String(v).trim().slice(0, 200));

  /**
   * The patient's age as text, from a YYYY-MM-DD date of birth: under 1 month in days ("12 days"), under 2 years in
   * months ("8 months"), otherwise years ("10 years"). Empty when the date is missing or not a date, or in the future.
   * The date of birth is used here and then dropped.
   */
  function ageText(dob, now) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dob || ""));
    if (!m) return "";
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return "";
    let months = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - mo);
    if (now.getDate() < d) months -= 1;
    if (months < 0) return "";
    if (months < 1) {
      const born = Date.UTC(y, mo - 1, d);
      const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const days = Math.floor((today - born) / 86400000);
      if (days < 0) return "";
      return days === 1 ? "1 day" : `${days} days`;
    }
    if (months < 24) return months === 1 ? "1 month" : `${months} months`;
    const years = Math.floor(months / 12);
    return years === 1 ? "1 year" : `${years} years`;
  }

  /** The fields kept from one patient response (listed at the top of this file), and nothing else. */
  function pickPatient(o) {
    const admission = o.active_admission && typeof o.active_admission === "object" ? o.active_admission : null;
    return {
      id: str(o.id).toLowerCase(),
      fullName: str(o.full_name),
      sex: str(o.sex).toLowerCase(),
      phone: str(o.phone).slice(0, 30),
      age: ageText(o.date_of_birth, new Date()),
      ward: admission ? str(admission.ward_name) : "",
      bed: admission ? str(admission.bed_name) : "",
      at: Date.now(),
    };
  }

  /** The fields kept from an investigation (listed at the top of this file), and nothing else. */
  function pick(o) {
    return {
      id: str(o.id).toLowerCase(),
      investigationRef: str(o.investigation_number),
      mrn: str(o.patient_mrn),
      testName: str(o.lab_test_name),
      payment: str(o.payment_status),
      status: str(o.status),
      destination: str(o.destination_name),
      invoice: str(o.invoice_number),
      patientUserId: str(o.patient_user_id).toLowerCase(),
      patientName: str(o.patient_name),
      inpatient: !!str(o.inpatient_id),
      admissionId: str(o.inpatient_id).toLowerCase(),
      outpatient: !!str(o.outpatient_id),
      startedAt: str(o.started_at),
      preparedAt: str(o.prepared_at),
      verifiedAt: str(o.verified_at),
      completedAt: str(o.completed_at),
      startedBy: str(o.started_by_name),
      preparedBy: str(o.prepared_by_name),
      verifiedBy: str(o.verified_by_name),
      specimen: str(o.specimen_type).slice(0, 60),
      at: Date.now(),
    };
  }

  /** Every object in the response that looks like an investigation (a list, a page of a list, or one). */
  function findRows(node, out, depth) {
    if (!node || typeof node !== "object" || depth > 6 || out.length >= MAX_ROWS) return;
    if (Array.isArray(node)) {
      for (const item of node) findRows(item, out, depth + 1);
      return;
    }
    if (typeof node.id === "string" && typeof node.investigation_number === "string") {
      out.push(pick(node));
      return;
    }
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (v && typeof v === "object") findRows(v, out, depth + 1);
    }
  }

  /** The address without its query, with ids and long numbers replaced, so it can be shown safely. */
  function pathOf(url) {
    try {
      const u = new URL(String(url), location.href);
      return u.pathname.replace(UUID_RE, ":id").replace(/\/\d{3,}/g, "/:n");
    } catch {
      return null;
    }
  }

  function send(message) {
    try {
      window.postMessage({ __ct: "hook", ...message }, location.origin);
    } catch {
      /* nothing to do */
    }
  }

  function note(path, rows) {
    const last = seen[seen.length - 1];
    if (last && last.path === path && last.rows === rows) return;
    seen.push({ path, rows });
    if (seen.length > MAX_SEEN) seen.shift();
  }

  /** One patient response: keep the allowlisted fields (the date of birth becomes an age here and is dropped). */
  function reportPatient(path, json) {
    try {
      const data = json && typeof json === "object" ? json.data : null;
      if (!data || typeof data !== "object" || Array.isArray(data)) return;
      const patient = pickPatient(data);
      if (!patient.id) return;
      patients.set(patient.id, patient);
      while (patients.size > MAX_PATIENTS) patients.delete(patients.keys().next().value);
      note(path, 1);
      send({ type: "patient", patient, path });
    } catch {
      /* ignore */
    }
  }

  function report(path, json) {
    if (PATIENT_RE.test(path)) return reportPatient(path, json);
    try {
      const rows = [];
      findRows(json, rows, 0);
      for (const row of rows) {
        if (row.id) store.set(row.id, row);
      }
      while (store.size > MAX_ROWS) store.delete(store.keys().next().value);
      note(path, rows.length);
      send({ type: "data", rows, path, rowCount: rows.length });
    } catch {
      /* ignore */
    }
  }

  function countOnly(path) {
    note(path, null);
    send({ type: "seen", path });
  }

  // --- fetch --------------------------------------------------------------------------------------

  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function (...args) {
      const promise = originalFetch.apply(this, args);
      try {
        const first = args[0];
        const url = first && typeof first === "object" && "url" in first ? first.url : first;
        const path = pathOf(url);
        if (path && API_RE.test(path)) {
          if (!PARSE_RE.test(path) && !PATIENT_RE.test(path)) {
            countOnly(path);
          } else {
            // Registered before the page gets the promise, so the clone happens before the page reads it.
            promise
              .then((res) => {
                if (!res || !res.ok) return;
                return res
                  .clone()
                  .json()
                  .then((json) => report(path, json));
              })
              .catch(() => {});
          }
        }
      } catch {
        /* never break the portal */
      }
      return promise;
    };
  }

  // --- XMLHttpRequest -----------------------------------------------------------------------------

  const urls = new WeakMap();
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (...args) {
    try {
      urls.set(this, args[1]);
    } catch {
      /* ignore */
    }
    return originalOpen.apply(this, args);
  };

  function readXhr(xhr, path) {
    if (xhr.status < 200 || xhr.status >= 300) return;
    const type = xhr.responseType;
    if (type === "" || type === "text") return report(path, JSON.parse(xhr.responseText));
    if (type === "json") return report(path, xhr.response);
    if (type === "arraybuffer") return report(path, JSON.parse(new TextDecoder().decode(xhr.response)));
    if (type === "blob") {
      return xhr.response
        .text()
        .then((text) => report(path, JSON.parse(text)))
        .catch(() => {});
    }
  }

  XMLHttpRequest.prototype.send = function (...args) {
    try {
      const url = urls.get(this);
      const path = url ? pathOf(url) : null;
      if (path && API_RE.test(path)) {
        if (!PARSE_RE.test(path) && !PATIENT_RE.test(path)) {
          countOnly(path);
        } else {
          this.addEventListener("load", () => {
            try {
              readXhr(this, path);
            } catch {
              /* not JSON, or not readable: ignore */
            }
          });
        }
      }
    } catch {
      /* never break the portal */
    }
    return originalSend.apply(this, args);
  };

  // --- hand what was kept to content.js ---------------------------------------------------------------

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.__ct !== "content") return;
    if (event.data.type === "ping") {
      send({ type: "hello", rows: Array.from(store.values()), patients: Array.from(patients.values()), seen: seen.slice() });
    }
  });
})();
