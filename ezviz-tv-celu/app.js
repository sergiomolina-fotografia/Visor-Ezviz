(function () {
  "use strict";

  var CONFIG = {
    serverUrl: "http://192.168.0.106:8088",
    cam1Serial: "BE3871590",
    cam2Serial: "J92500664"
  };

  if (window.EZVIZ_LOCAL_CONFIG) {
    for (var k in window.EZVIZ_LOCAL_CONFIG) {
      if (Object.prototype.hasOwnProperty.call(window.EZVIZ_LOCAL_CONFIG, k)) {
        CONFIG[k] = window.EZVIZ_LOCAL_CONFIG[k];
      }
    }
  }

  var currentCam = CONFIG.cam1Serial;
  var currentCamName = "Galería";
  var selectedDaysAgo = 0;
  var focusZone = "controls"; // "controls" | "dates" | "records"
  var controlButtons = [];
  var dateButtons = [];
  var recordItems = [];
  var focusIdx = 0;

  var logPanel = document.getElementById("log-panel");
  var statusBar = document.getElementById("status-bar");
  var recordsList = document.getElementById("records-list");
  var recordsCamLabel = document.getElementById("records-cam-label");

  // === 1. REGISTRO EN PANTALLA ===
  function appendLog(level, args) {
    var now = new Date();
    var ts = now.toTimeString().split(" ")[0];
    var text = Array.prototype.slice.call(args).map(function (item) {
      if (typeof item === "object" && item !== null) {
        try { return JSON.stringify(item); } catch (e) { return String(item); }
      }
      return String(item);
    }).join(" ");

    var line = document.createElement("div");
    line.className = "log-" + level;
    line.textContent = "[" + ts + "] " + text;
    logPanel.appendChild(line);
    logPanel.scrollTop = logPanel.scrollHeight;
  }

  var origLog = console.log, origWarn = console.warn, origError = console.error;
  console.log = function () { appendLog("info", arguments); origLog.apply(console, arguments); };
  console.warn = function () { appendLog("warn", arguments); origWarn.apply(console, arguments); };
  console.error = function () { appendLog("error", arguments); origError.apply(console, arguments); };

  window.onerror = function (msg, src, line, col, err) {
    appendLog("error", ["UNCAUGHT:", msg, "en", src + ":" + line + ":" + col, err ? err.stack : ""]);
    return false;
  };

  // Monitor de memoria cada 5s
  setInterval(function () {
    var ramText = "--";
    if (window.performance && performance.memory) {
      ramText = Math.round(performance.memory.usedJSHeapSize / (1024 * 1024)) + " MB";
    }
    var v = document.querySelector("video");
    var state = (v && !v.paused) ? "Reproduciendo" : "Detenido";
    statusBar.textContent = currentCamName + " | " + state + " | RAM: " + ramText;
  }, 5000);

  // === 2. REPRODUCCIÓN NATIVA HLS (LG <video>) ===
  function stopPlayer(callback) {
    var container = document.getElementById("video-container");
    var video = container.querySelector("video");
    if (video) {
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch (e) {}
    }
    container.innerHTML = "";
    if (callback) callback();
  }

  function startNativeHls(url, label) {
    stopPlayer(function () {
      appendLog("ok", ["Iniciando transmisión (" + (label || "Video") + ")..."]);
      var container = document.getElementById("video-container");
      var video = document.createElement("video");
      video.autoplay = true;
      video.controls = true;
      video.playsInline = true;

      video.addEventListener("loadedmetadata", function () {
        appendLog("ok", ["Metadata lista: " + video.videoWidth + "x" + video.videoHeight]);
      });
      video.addEventListener("playing", function () {
        appendLog("ok", ["Reproduciendo por hardware nativo"]);
      });
      video.addEventListener("error", function () {
        var err = video.error;
        var msg = err ? "Código " + err.code + " (" + (err.message || "Fallo decodificación/red") + ")" : "Error de red/servidor";
        appendLog("err", ["Error en reproductor:", msg]);
        if (currentCam === CONFIG.cam2Serial && url.indexOf("playback") !== -1) {
          appendLog("warn", ["Nota: El modelo C3TN no expone RTSP directo para microSD."]);
        }
      });

      video.src = url;
      container.appendChild(video);
      var p = video.play();
      if (p && typeof p.catch === "function") {
        p.catch(function (e) {
          console.warn("Aviso play():", e.message);
          appendLog("warn", ["Aviso reproducción:", e.message]);
        });
      }
    });
  }

  function playLive(serial, name) {
    currentCam = serial;
    currentCamName = name;
    recordsCamLabel.textContent = name;
    document.getElementById("btn-cam1").classList.toggle("active-cam", serial === CONFIG.cam1Serial);
    document.getElementById("btn-cam2").classList.toggle("active-cam", serial === CONFIG.cam2Serial);
    var url = CONFIG.serverUrl + "/api/stream/" + serial + "/live.m3u8";
    startNativeHls(url, "En vivo: " + name);
  }

  function pad2(n) {
    return n < 10 ? "0" + n : "" + n;
  }

  function formatRealLocalTime(isoStr) {
    if (!isoStr) return "";
    var t = isoStr.indexOf("T") !== -1 ? isoStr.split("T")[1] : (isoStr.indexOf(" ") !== -1 ? isoStr.split(" ")[1] : isoStr);
    return t.replace("Z", "").slice(0, 8);
  }

  function formatRealLocalDate(isoStr) {
    if (!isoStr) return "";
    var datePart = isoStr.split("T")[0] || isoStr.split(" ")[0] || "";
    var parts = datePart.split("-");
    if (parts.length === 3) {
      return parts[2] + "/" + parts[1];
    }
    return datePart;
  }

  function getDateString(daysAgo) {
    var d = new Date();
    d.setDate(d.getDate() - daysAgo);
    var yyyy = d.getFullYear();
    var mm = pad2(d.getMonth() + 1);
    var dd = pad2(d.getDate());
    return yyyy + "-" + mm + "-" + dd;
  }

  function loadRecords(daysAgo) {
    selectedDaysAgo = daysAgo;
    var dateStr = getDateString(daysAgo);
    recordsList.innerHTML = '<div style="color: #38bdf8; text-align: center; margin-top: 40px; font-size: 18px;">Buscando grabaciones del ' + dateStr + '...</div>';
    appendLog("info", ["Consultando grabaciones de", currentCamName, "en fecha", dateStr]);

    var xhr = new XMLHttpRequest();
    xhr.open("GET", CONFIG.serverUrl + "/api/cameras/" + currentCam + "/records?date=" + dateStr + "&size=100");
    xhr.timeout = 10000;
    xhr.onload = function () {
      if (xhr.status === 200) {
        try {
          var res = JSON.parse(xhr.responseText);
          renderRecords(res.records || [], dateStr);
        } catch (e) {
          recordsList.innerHTML = '<div style="color: #f87171; text-align: center;">Error al procesar respuesta JSON</div>';
        }
      } else {
        recordsList.innerHTML = '<div style="color: #f87171; text-align: center;">Error del servidor (' + xhr.status + ')</div>';
      }
    };
    xhr.onerror = function () {
      recordsList.innerHTML = '<div style="color: #f87171; text-align: center;">No se pudo conectar con el servidor local</div>';
    };
    xhr.send();
  }

  function renderRecords(records, dateStr) {
    recordsList.innerHTML = "";
    if (records.length === 0) {
      recordsList.innerHTML = '<div style="color: #94a3b8; text-align: center; margin-top: 50px; font-size: 18px;">No hay eventos grabados el ' + dateStr + '</div>';
      return;
    }

    appendLog("ok", ["Encontradas " + records.length + " grabaciones (Hora Mendoza UTC-3)"]);
    recordItems = [];

    // Mostrar las grabaciones más recientes primero (orden descendente)
    var sortedRecords = records.slice().reverse();

    sortedRecords.forEach(function (rec, index) {
      var item = document.createElement("div");
      item.tabIndex = 0;
      
      var localStart = formatRealLocalTime(rec.begin);
      var localEnd = formatRealLocalTime(rec.end);
      var isAlarm = rec.type === "ALARM";

      var isGaleriaH3c = (currentCam === CONFIG.cam1Serial || currentCam === "BE3871590" || (currentCamName && currentCamName.toLowerCase().indexOf("galer") !== -1));
      var isPerson = (isAlarm && isGaleriaH3c) ||
        (rec.type && (rec.type === "HUMAN" || rec.type === "PERSON" || rec.type.indexOf("HUMAN") !== -1)) ||
        (rec.name && rec.name.toLowerCase().indexOf("persona") !== -1);

      var tagLabel = "REC";
      var tagClass = "thumb-tag tag-rec";
      var timeClass = "record-time-real";
      var itemClass = "record-item";

      if (isPerson) {
        tagLabel = "PERSONA";
        tagClass = "thumb-tag tag-ai-person";
        timeClass = "record-time-real time-ai-person";
        itemClass = "record-item item-ai-person";
      } else if (isAlarm) {
        tagLabel = "ALERTA";
        tagClass = "thumb-tag";
        timeClass = "record-time-real";
      }

      item.className = itemClass;

      item.innerHTML = 
        '<div class="record-thumb">' +
          '<span class="' + tagClass + '">' + tagLabel + '</span>' +
          '<span class="play-icon">▶</span>' +
        '</div>' +
        '<div class="record-info">' +
          '<div class="' + timeClass + '">' + localStart + '</div>' +
          '<div class="record-sub-real">' + localStart.slice(0, 5) + ' a ' + localEnd.slice(0, 5) + '</div>' +
        '</div>';
      
      item.addEventListener("click", function () {
        playRecordClip(rec, localStart, localEnd);
      });

      recordsList.appendChild(item);
      recordItems.push(item);
    });

    // Actualizar botones de fechas
    dateButtons.forEach(function (btn, idx) {
      btn.classList.toggle("active-date", idx === selectedDaysAgo);
    });
  }

  function playRecordClip(rec, localStart, localEnd) {
    var lStart = localStart || formatRealLocalTime(rec.begin);
    var lEnd = localEnd || formatRealLocalTime(rec.end);
    appendLog("ok", ["Reproduciendo grabación: " + lStart + " a " + lEnd + " (Hora Mendoza)"]);
    var b = rec.begin.replace(/[-:]/g, "");
    if (!b.endsWith("Z")) b += "Z";
    var e = rec.end.replace(/[-:]/g, "");
    if (!e.endsWith("Z")) e += "Z";
    var url = CONFIG.serverUrl + "/api/stream/" + currentCam + "/playback/live.m3u8?begin=" + b + "&end=" + e;
    startNativeHls(url, "microSD " + currentCamName + " " + lStart);
  }

  // === 4. NAVEGACIÓN Y CONTROL REMOTO ===
  function updateFocus() {
    // Limpiar focos anteriores
    document.querySelectorAll(".focused").forEach(function (el) { el.classList.remove("focused"); });

    if (focusZone === "controls") {
      if (controlButtons[focusIdx]) {
        controlButtons[focusIdx].classList.add("focused");
        controlButtons[focusIdx].focus();
      }
    } else if (focusZone === "dates") {
      if (dateButtons[focusIdx]) {
        dateButtons[focusIdx].classList.add("focused");
        dateButtons[focusIdx].focus();
      }
    } else if (focusZone === "records") {
      if (recordItems[focusIdx]) {
        recordItems[focusIdx].classList.add("focused");
        recordItems[focusIdx].focus();
        recordItems[focusIdx].scrollIntoView({ block: "nearest" });
      }
    }
  }

  function handleAction(action) {
    if (action === "cam1") playLive(CONFIG.cam1Serial, "Galería");
    else if (action === "cam2") playLive(CONFIG.cam2Serial, "Living");
    else if (action === "load-records") loadRecords(selectedDaysAgo);
    else if (action === "stop") stopPlayer(function () { appendLog("info", ["Reproductor detenido"]); });
    else if (action === "clear") { logPanel.innerHTML = ""; appendLog("ok", ["Registro limpiado"]); }
  }

  function goChannelUp() {
    if (recordItems && recordItems.length > 0) {
      focusZone = "records";
      if (focusIdx > 0) {
        focusIdx--;
      }
      updateFocus();
      appendLog("info", ["CH+ Siguiente clip (" + (focusIdx + 1) + "/" + recordItems.length + ")"]);
      if (recordItems[focusIdx]) recordItems[focusIdx].click();
    } else {
      if (currentCam === CONFIG.cam1Serial) {
        playLive(CONFIG.cam2Serial, "Living");
      } else {
        playLive(CONFIG.cam1Serial, "Galería");
      }
    }
  }

  function goChannelDown() {
    if (recordItems && recordItems.length > 0) {
      focusZone = "records";
      if (focusIdx < recordItems.length - 1) {
        focusIdx++;
      }
      updateFocus();
      appendLog("info", ["CH- Anterior clip (" + (focusIdx + 1) + "/" + recordItems.length + ")"]);
      if (recordItems[focusIdx]) recordItems[focusIdx].click();
    } else {
      if (currentCam === CONFIG.cam2Serial) {
        playLive(CONFIG.cam1Serial, "Galería");
      } else {
        playLive(CONFIG.cam2Serial, "Living");
      }
    }
  }

  document.addEventListener("keydown", function (ev) {
    var code = ev.keyCode;

    // Remapeo de atajos numéricos y canales del control remoto
    if (code === 49) { playLive(CONFIG.cam1Serial, "Galería"); return; }             // [1] Galería
    if (code === 50) { playLive(CONFIG.cam2Serial, "Living"); return; }              // [2] Living
    if (code === 52 || code === 82) { loadRecords(selectedDaysAgo); return; }        // [4] Grabaciones (o R)
    if (code === 53) { handleAction("stop"); return; }                               // [5] Detener
    if (code === 54) { handleAction("clear"); return; }                              // [6] Limpiar
    if (code === 55) { loadRecords(0); return; }                                     // [7] Hoy
    if (code === 56) { loadRecords(1); return; }                                     // [8] Ayer
    if (code === 57) { loadRecords(2); return; }                                     // [9] Hace dos días
    if (code === 33 || code === 427 || ev.key === "ChannelUp") { goChannelUp(); return; }   // [CH+] Siguiente
    if (code === 34 || code === 428 || ev.key === "ChannelDown") { goChannelDown(); return; } // [CH-] Anterior

    // Tecla BACK de webOS (461) o Escape
    if (code === 461 || code === 27) {
      stopPlayer(function () {
        if (window.webOSSystem && window.webOSSystem.platformBack) window.webOSSystem.platformBack();
        else window.close();
      });
      return;
    }

    // Flecha DERECHA (39)
    if (code === 39) {
      if (focusZone === "controls") {
        if (focusIdx < controlButtons.length - 1) focusIdx++;
        else { focusZone = "dates"; focusIdx = 0; }
      } else if (focusZone === "dates") {
        if (focusIdx < dateButtons.length - 1) focusIdx++;
      } else if (focusZone === "records") {
        // En cuadrícula de 2 columnas: si está en columna izquierda (par), va a la columna derecha
        if (focusIdx % 2 === 0 && focusIdx + 1 < recordItems.length) {
          focusIdx++;
        }
      }
      updateFocus();
    }
    // Flecha IZQUIERDA (37)
    else if (code === 37) {
      if (focusZone === "dates") {
        if (focusIdx > 0) focusIdx--;
        else { focusZone = "controls"; focusIdx = controlButtons.length - 1; }
      } else if (focusZone === "records") {
        // En cuadrícula de 2 columnas: si está en columna derecha (impar), va a la izquierda
        if (focusIdx % 2 === 1) {
          focusIdx--;
        } else {
          // Si ya está en la columna izquierda, regresa a la botonera principal
          focusZone = "controls";
          focusIdx = 2; // [R] Ver Grabaciones
        }
      } else if (focusZone === "controls") {
        if (focusIdx > 0) focusIdx--;
      }
      updateFocus();
    }
    // Flecha ABAJO (40)
    else if (code === 40) {
      if (focusZone === "dates") {
        if (recordItems.length > 0) { focusZone = "records"; focusIdx = 0; }
      } else if (focusZone === "records") {
        // Bajar una fila completa (+2)
        if (focusIdx + 2 < recordItems.length) {
          focusIdx += 2;
        } else if (focusIdx % 2 === 0 && focusIdx + 1 < recordItems.length) {
          focusIdx += 1; // Si no hay fila siguiente pero hay un elemento impar al lado
        }
      }
      updateFocus();
    }
    // Flecha ARRIBA (38)
    else if (code === 38) {
      if (focusZone === "records") {
        // Subir una fila completa (-2)
        if (focusIdx >= 2) {
          focusIdx -= 2;
        } else {
          // Si está en la primera fila (0 o 1), sube a la fila de fechas
          focusZone = "dates";
          focusIdx = selectedDaysAgo >= 0 && selectedDaysAgo < dateButtons.length ? selectedDaysAgo : 0;
        }
      }
      updateFocus();
    }
    // Tecla ENTER / OK (13)
    else if (code === 13) {
      if (focusZone === "controls") {
        handleAction(controlButtons[focusIdx].getAttribute("data-action"));
      } else if (focusZone === "dates") {
        var days = parseInt(dateButtons[focusIdx].getAttribute("data-days"), 10);
        loadRecords(days);
      } else if (focusZone === "records") {
        if (recordItems[focusIdx]) recordItems[focusIdx].click();
      }
    }
  });

  window.addEventListener("load", function () {
    controlButtons = Array.prototype.slice.call(document.querySelectorAll("#controls button"));
    dateButtons = Array.prototype.slice.call(document.querySelectorAll(".date-row button"));

    controlButtons.forEach(function (btn) {
      btn.addEventListener("click", function () { handleAction(this.getAttribute("data-action")); });
    });

    dateButtons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var days = parseInt(this.getAttribute("data-days"), 10);
        loadRecords(days);
      });
    });

    updateFocus();
    appendLog("ok", ["EZVIZ TV listo: [1]Galería [2]Living [4]Grabaciones [5]Detener [6]Limpiar [7..9]Fechas [CH+/-]Sig/Ant"]);
    appendLog("info", ["Servidor configurado en: " + CONFIG.serverUrl]);
  });
})();
