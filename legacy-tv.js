(function () {
  "use strict";

  var localReceiver = window.CORPORATE_SCREEN_RECEIVER_LOCAL === true;
  var PARENT_ORIGIN = localReceiver ? window.location.protocol + "//" + window.location.host : "https://telas.telacorporativa.com.br";
  var PUBLIC_BASE = localReceiver ? PARENT_ORIGIN + "/roulette-tv/" : "https://victoralvees44.github.io/korax-rewards/";
  var BACKEND_PUBLICO = "https://script.google.com/macros/s/AKfycby7kd3UAutZJKSMWHYBFf8Lj0o2xYxAammezuomd8pZPYhrx0FC9ClI2j37eGiGOgHa3Q/exec";
  var SOUND_URLS = {
    giro: PUBLIC_BASE + "assets/audio/roleta-girando.mp3",
    vitoria: PUBLIC_BASE + "assets/audio/palmas.mp3",
    derrota: PUBLIC_BASE + "assets/audio/naruto-sad.mp3"
  };
  var query = parseQuery(window.location.search || "");
  var userAgent = String((window.navigator && window.navigator.userAgent) || "");
  var incorporado = false;
  try { incorporado = window.self !== window.top; } catch (error) { incorporado = true; }
  var referenciadorCorporativo = /(^|\/\/)([^/]*\.)?telacorporativa\.com\.br(?=[:/]|$)/i.test(String(document.referrer || ""));
  if (localReceiver && incorporado) {
    try { referenciadorCorporativo = window.parent.location.protocol + "//" + window.parent.location.host === PARENT_ORIGIN; } catch (error) { referenciadorCorporativo = false; }
  }
  var managedRelay = query.relay === "1" && incorporado && referenciadorCorporativo;
  var navegadorDeTv = /(smart[ -]?tv|tizen|web0s|webos|netcast|hbbtv|viera|inettvbrowser|maple|smart-hub|bravia|aft[a-z0-9]*|crkey|roku|hisense|vewd|opera tv|nettv|dtv|ce-html|android[^)]*\btv\b|; wv\))/i.test(userAgent);
  var scriptDeTeste = document.createElement("script");
  var semSuporteAModulos = !("noModule" in scriptDeTeste);
  var modoLegadoAutomatico = incorporado || referenciadorCorporativo || navegadorDeTv || semSuporteAModulos;
  if (query.legacy !== "1" && !modoLegadoAutomatico) return;

  // Impede o módulo moderno de disputar o mesmo DOM quando o receptor leve
  // foi escolhido automaticamente pelo dispositivo ou pela Corporate Screen.
  window.KORAX_MODO_LEGADO_ATIVO = true;

  var EVENT_WINDOW_MS = 2 * 60 * 1000;
  var POLL_INTERVAL_MS = 900;
  var RESULT_DISPLAY_MS = 12000;
  var state = {
    config: null,
    brandConfig: null,
    pendingWake: null,
    profile: "",
    angle: 0,
    spinning: false,
    spinGeneration: 0,
    startTimer: 0,
    lastEventId: "",
    activeResultId: "",
    participantName: "",
    pollTimer: 0,
    resultTimer: 0,
    pollGeneration: 0
  };

  function parseQuery(value) {
    var result = {};
    var source = String(value || "").replace(/^\?/, "");
    if (!source) return result;
    var entries = source.split("&");
    for (var index = 0; index < entries.length; index += 1) {
      var pair = entries[index].split("=");
      try {
        result[decodeURIComponent(pair[0] || "")] = decodeURIComponent(String(pair.slice(1).join("=") || "").replace(/\+/g, " "));
      } catch (error) {}
    }
    return result;
  }

  function addClass(node, name) {
    if (!node || (" " + node.className + " ").indexOf(" " + name + " ") >= 0) return;
    node.className += (node.className ? " " : "") + name;
  }

  function removeClass(node, name) {
    if (!node) return;
    node.className = (" " + node.className + " ").replace(" " + name + " ", " ").replace(/^\s+|\s+$/g, "");
  }

  function backendUrl() {
    var config = window.CONFIG_PADRAO || {};
    return config.webhook && config.webhook.url ? String(config.webhook.url) : BACKEND_PUBLICO;
  }

  function request(action, params, callback) {
    var url = backendUrl();
    if (!url) return callback(new Error("Backend nao configurado."));
    var parts = ["acao=" + encodeURIComponent(action)];
    var key;
    params = params || {};
    for (key in params) {
      if (Object.prototype.hasOwnProperty.call(params, key)) parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(params[key]));
    }
    var xhr = new XMLHttpRequest();
    var finished = false;
    var timeout = window.setTimeout(function () {
      if (finished) return;
      finished = true;
      try { xhr.abort(); } catch (error) {}
      callback(new Error("Tempo de resposta excedido."));
    }, 15000);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4 || finished) return;
      finished = true;
      window.clearTimeout(timeout);
      if (xhr.status < 200 || xhr.status >= 300) return callback(new Error("HTTP " + xhr.status));
      try {
        var payload = JSON.parse(xhr.responseText);
        if (!payload || payload.status !== "sucesso") return callback(new Error((payload && payload.mensagem) || "Resposta invalida."));
        callback(null, payload);
      } catch (error) { callback(error); }
    };
    xhr.onerror = function () {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      callback(new Error("Falha de rede."));
    };
    xhr.open("GET", url + (url.indexOf("?") >= 0 ? "&" : "?") + parts.join("&"), true);
    xhr.send(null);
  }

  function byId(id) { return document.getElementById(id); }

  function prepareAudio() {
    var sources = {
      audioGiro: SOUND_URLS.giro,
      audioVitoria: SOUND_URLS.vitoria,
      audioDerrota: SOUND_URLS.derrota
    };
    var id;
    for (id in sources) {
      if (!Object.prototype.hasOwnProperty.call(sources, id)) continue;
      var audio = byId(id);
      if (!audio) continue;
      audio.src = sources[id];
      audio.preload = "auto";
      audio.volume = 1;
      if (id === "audioGiro") audio.loop = true;
      try { audio.load(); } catch (error) {}
    }
  }

  function playAudio(id) {
    var audio = byId(id);
    if (!audio || !audio.play) return;
    try {
      audio.currentTime = 0;
      var playback = audio.play();
      if (playback && playback["catch"]) playback["catch"](function () {});
    } catch (error) {}
  }

  function stopAudio(id) {
    var audio = byId(id);
    if (!audio) return;
    try {
      if (audio.pause) audio.pause();
      audio.currentTime = 0;
    } catch (error) {}
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement || null;
  }

  function enterFullscreen() {
    if (fullscreenElement()) return;
    var root = document.documentElement;
    if (!root) return;
    var request = root.requestFullscreen || root.webkitRequestFullscreen || root.mozRequestFullScreen || root.msRequestFullscreen;
    if (!request) return;
    try {
      var result = request.call(root);
      if (result && result["catch"]) result["catch"](function () {});
    } catch (error) {}
  }

  function updateFullscreenButton() {
    var button = byId("btnTelaCheia");
    if (!button) return;
    button.style.display = fullscreenElement() ? "none" : "block";
  }

  function prepareFullscreen() {
    var button = byId("btnTelaCheia");
    var root = document.documentElement;
    var supported = root && (root.requestFullscreen || root.webkitRequestFullscreen || root.mozRequestFullScreen || root.msRequestFullscreen);
    if (!button || !supported) return;
    button.disabled = false;
    button.innerHTML = "&#x26F6; TELA CHEIA";
    button.title = "Ativar tela cheia";
    button.setAttribute("aria-label", "Ativar tela cheia");
    button.onclick = function (event) {
      if (event && event.stopPropagation) event.stopPropagation();
      enterFullscreen();
    };
    var interaction = function () { enterFullscreen(); };
    if (document.addEventListener) {
      document.addEventListener("click", interaction, false);
      document.addEventListener("touchend", interaction, false);
      document.addEventListener("keydown", function (event) {
        if (!event || event.keyCode === 13) enterFullscreen();
      }, false);
      document.addEventListener("fullscreenchange", updateFullscreenButton, false);
      document.addEventListener("webkitfullscreenchange", updateFullscreenButton, false);
    }
    updateFullscreenButton();
    // Alguns players em modo kiosk permitem a solicitação sem interação.
    // Onde o navegador bloquear, o botão ou a tecla Enter concluem a ação.
    window.setTimeout(enterFullscreen, 350);
  }

  function prepareLayout() {
    addClass(document.body, "modo-tela");
    addClass(document.body, "modo-tela-legado");
    var modalProfile = byId("modalPerfil");
    if (modalProfile) addClass(modalProfile, "oculto");
    var button = byId("btnGirar");
    if (button) {
      button.disabled = true;
      byId("textoCentral").innerHTML = "AGUARDANDO";
    }
    resizeWheel();
    if (window.addEventListener) window.addEventListener("resize", resizeWheel, false);
    else if (window.attachEvent) window.attachEvent("onresize", resizeWheel);
  }

  function resizeWheel() {
    var wrap = document.querySelector ? document.querySelector(".arena__roleta-wrap") : null;
    if (!wrap) return;
    var viewportHeight = window.innerHeight || 720;
    var viewportWidth = window.innerWidth || 1280;
    // Reserva somente o cabeçalho, o título e o status. O restante da área
    // cedida pelo player fica para a roleta, sem cortar a borda inferior.
    var width = Math.min(viewportHeight - 112, viewportWidth * 0.94, 900);
    width = Math.max(260, Math.floor(width));
    wrap.style.width = width + "px";
    wrap.style.height = width + "px";
  }

  function setStatus(text, connected) {
    var node = byId("statusTela");
    if (!node) return;
    node.innerHTML = text;
    removeClass(node, "oculto");
    if (connected) addClass(node, "status-tela--conectado");
    else removeClass(node, "status-tela--conectado");
  }

  function safeColor(value, fallback) {
    return /^#[0-9a-f]{3,8}$/i.test(String(value || "")) ? String(value) : fallback;
  }

  function applyConfig(profile, config) {
    state.profile = String(profile || state.profile || "Roleta Comercial");
    state.config = config || state.config || window.CONFIG_PADRAO || {};
    var company = state.config.empresa || {};
    var stage = byId("palco");
    if (stage) stage.style.backgroundColor = safeColor(company.corSecundaria, "#070B14");
    var background = byId("fundoPersonalizado");
    if (background) background.style.backgroundImage = company.planoFundoUrl ? "url('" + String(company.planoFundoUrl).replace(/[\"'\\\r\n]/g, "") + "')" : "none";
    var title = byId("topoTitulo");
    if (title) {
      title.innerHTML = escapeHtml(company.tituloRoleta || "Roleta da Sorte");
      title.style.color = safeColor(company.corPrimaria, "#C9A227");
    }
    var topName = byId("nomeEmpresaTopo");
    var topLogo = byId("logoEmpresa");
    var centerLogo = byId("logoCentral");
    var centerText = byId("textoCentral");
    if (company.logoUrl) {
      if (topLogo) { topLogo.src = company.logoUrl; removeClass(topLogo, "oculto"); }
      if (centerLogo) { centerLogo.src = company.logoUrl; removeClass(centerLogo, "oculto"); }
      if (centerText) addClass(centerText, "oculto");
      if (topName) addClass(topName, "oculto");
    } else {
      if (topLogo) addClass(topLogo, "oculto");
      if (centerLogo) addClass(centerLogo, "oculto");
      if (centerText) { centerText.innerHTML = "AGUARDANDO"; removeClass(centerText, "oculto"); }
      if (topName) { topName.innerHTML = escapeHtml(company.nome || "Korax"); removeClass(topName, "oculto"); }
    }
    var selected = byId("nomePerfilSelecionado");
    if (selected) selected.innerHTML = escapeHtml(state.profile);
    drawWheel(state.angle);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function wheelPrizes() {
    return state.config && state.config.premios && state.config.premios.length ? state.config.premios : [];
  }

  function createSvgNode(name, attributes) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", name);
    var key;
    for (key in attributes) {
      if (Object.prototype.hasOwnProperty.call(attributes, key)) node.setAttribute(key, attributes[key]);
    }
    return node;
  }

  function sectorPath(center, radius, start, end) {
    var startX = center + Math.cos(start) * radius;
    var startY = center + Math.sin(start) * radius;
    var endX = center + Math.cos(end) * radius;
    var endY = center + Math.sin(end) * radius;
    var largeArc = end - start > Math.PI ? 1 : 0;
    return "M " + center + " " + center + " L " + startX + " " + startY + " A " + radius + " " + radius + " 0 " + largeArc + " 1 " + endX + " " + endY + " Z";
  }

  function ensureSvgWheel(canvas) {
    var wheel = byId("roletaLegadaSvg");
    if (wheel) return wheel;
    if (!document.createElementNS || !canvas || !canvas.parentNode) return null;
    wheel = createSvgNode("svg", {
      id: "roletaLegadaSvg",
      "class": "roleta-legada-svg",
      viewBox: "0 0 720 720",
      width: "720",
      height: "720",
      role: "img",
      "aria-label": "Roleta de premios"
    });
    canvas.parentNode.insertBefore(wheel, canvas.nextSibling);
    canvas.style.display = "none";
    return wheel;
  }

  function drawSvgWheel(angle) {
    var canvas = byId("canvasRoleta");
    var wheel = ensureSvgWheel(canvas);
    if (!wheel) return false;
    while (wheel.firstChild) wheel.removeChild(wheel.firstChild);
    var prizes = wheelPrizes();
    var count = prizes.length || 1;
    var center = 360;
    var radius = 350;
    var slice = Math.PI * 2 / count;
    for (var index = 0; index < count; index += 1) {
      var prize = prizes[index] || { nome: "Aguardando", cor: "#334155" };
      var start = -Math.PI / 2 + index * slice;
      var end = start + slice;
      var sector;
      if (count === 1) {
        sector = createSvgNode("circle", { cx: center, cy: center, r: radius });
      } else {
        sector = createSvgNode("path", { d: sectorPath(center, radius, start, end) });
      }
      sector.setAttribute("fill", safeColor(prize.cor, "#64748b"));
      sector.setAttribute("stroke", "#ffffff");
      sector.setAttribute("stroke-opacity", "0.32");
      sector.setAttribute("stroke-width", "2");
      wheel.appendChild(sector);

      var middleDegrees = (start + slice / 2) * 180 / Math.PI;
      var group = createSvgNode("g", { transform: "translate(360 360) rotate(" + middleDegrees + ")" });
      var label = createSvgNode("text", {
        x: "326",
        y: "0",
        dy: "7",
        "text-anchor": "end",
        fill: "#111111",
        "font-family": "Arial, sans-serif",
        "font-size": count > 10 ? "17" : "20",
        "font-weight": "bold"
      });
      var text = String(prize.nome || "Premio");
      if (text.length > 18) text = text.substring(0, 17) + "...";
      label.appendChild(document.createTextNode(text));
      group.appendChild(label);
      wheel.appendChild(group);
    }
    wheel.appendChild(createSvgNode("circle", {
      cx: "360",
      cy: "360",
      r: "352",
      fill: "none",
      stroke: safeColor(state.config && state.config.empresa && state.config.empresa.corPrimaria, "#C9A227"),
      "stroke-width": "10"
    }));
    setRotation(wheel, angle || 0);
    return true;
  }

  function drawWheel(angle) {
    var canvas = byId("canvasRoleta");
    if (!canvas) return;
    if (drawSvgWheel(angle)) return;
    if (!canvas.getContext) return;
    var context = canvas.getContext("2d");
    if (!context) return;
    var prizes = wheelPrizes();
    var count = prizes.length || 1;
    var radius = canvas.width / 2;
    var slice = Math.PI * 2 / count;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.translate(radius, radius);
    for (var index = 0; index < count; index += 1) {
      var prize = prizes[index] || { nome: "Aguardando", cor: "#334155" };
      var start = -Math.PI / 2 + index * slice;
      context.beginPath();
      context.moveTo(0, 0);
      context.arc(0, 0, radius - 6, start, start + slice, false);
      context.closePath();
      context.fillStyle = safeColor(prize.cor, "#64748b");
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = "rgba(255,255,255,0.28)";
      context.stroke();
      context.save();
      context.rotate(start + slice / 2);
      context.textAlign = "right";
      context.textBaseline = "middle";
      context.fillStyle = "#111111";
      context.font = "bold 20px Arial, sans-serif";
      var label = String(prize.nome || "Premio");
      if (label.length > 16) label = label.substring(0, 15) + "...";
      context.fillText(label, radius - 26, 0);
      context.restore();
    }
    context.beginPath();
    context.arc(0, 0, radius - 4, 0, Math.PI * 2, false);
    context.lineWidth = 8;
    context.strokeStyle = safeColor(state.config && state.config.empresa && state.config.empresa.corPrimaria, "#C9A227");
    context.stroke();
    context.restore();
    setRotation(canvas, angle || 0);
  }

  function setRotation(canvas, angle) {
    var value = "rotate(" + (angle * 180 / Math.PI) + "deg)";
    canvas.style.transform = value;
    canvas.style.webkitTransform = value;
  }

  function normalizeAngle(angle) {
    var turn = Math.PI * 2;
    return ((angle % turn) + turn) % turn;
  }

  function calculateFinalAngle(prize) {
    var prizes = wheelPrizes();
    var index = 0;
    for (var position = 0; position < prizes.length; position += 1) {
      if (String(prizes[position].id) === String(prize.id)) { index = position; break; }
    }
    var slice = Math.PI * 2 / Math.max(1, prizes.length);
    var targetSlice = -Math.PI / 2 + index * slice + slice / 2;
    var required = normalizeAngle(-Math.PI / 2 - targetSlice);
    var delta = normalizeAngle(required - normalizeAngle(state.angle));
    var turns = state.config && state.config.roleta && Number(state.config.roleta.voltasMinimas) || 6;
    return state.angle + turns * Math.PI * 2 + delta;
  }

  function animateSpin(prize, done, onStart) {
    var generation = state.spinGeneration;
    var canvas = byId("roletaLegadaSvg") || byId("canvasRoleta");
    var startAngle = state.angle;
    var finalAngle = calculateFinalAngle(prize);
    var duration = state.config && state.config.roleta && Number(state.config.roleta.duracaoGiroMs) || 4800;
    var started = null;
    var raf = window.requestAnimationFrame || window.webkitRequestAnimationFrame || function (callback) { return window.setTimeout(function () { callback(new Date().getTime()); }, 16); };
    function frame() {
      if (generation !== state.spinGeneration) return;
      // O relógio começa no primeiro quadro visível, inclusive se o aviso
      // chegou atrasado. Não pula segundos do giro para alcançar outra TV.
      var now = new Date().getTime();
      if (started === null) { started = now; if (onStart) onStart(); }
      var progress = Math.min(1, Math.max(0, now - started) / duration);
      var eased = 1 - Math.pow(1 - progress, 5);
      state.angle = startAngle + (finalAngle - startAngle) * eased;
      setRotation(canvas, state.angle);
      if (progress < 1) raf(frame);
      else {
        state.angle = normalizeAngle(finalAngle);
        setRotation(canvas, state.angle);
        done();
      }
    }
    raf(frame);
  }

  function showResult(prize, onFinished, participantName) {
    var overlay = byId("resultadoLegado");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "resultadoLegado";
      overlay.className = "resultado-legado";
      overlay.innerHTML = '<div class="resultado-legado__caixa"><div id="resultadoLegadoSelo" class="resultado-legado__selo">&#10003;</div><div id="resultadoLegadoKicker" class="resultado-legado__kicker"></div><div id="resultadoLegadoTitulo" class="resultado-legado__titulo"></div><div id="resultadoLegadoParticipante" class="resultado-legado__participante"></div><div id="resultadoLegadoPremio" class="resultado-legado__premio"></div><div id="resultadoLegadoDescricao" class="resultado-legado__descricao"></div></div>';
      document.body.appendChild(overlay);
    }
    var positive = prize.positivo !== false;
    overlay.className = "resultado-legado " + (positive ? "resultado-legado--positivo" : "resultado-legado--negativo");
    byId("resultadoLegadoSelo").innerHTML = positive ? "&#10003;" : "&#8635;";
    byId("resultadoLegadoKicker").innerHTML = positive ? "PR&Ecirc;MIO CONQUISTADO" : "TENTE NOVAMENTE";
    byId("resultadoLegadoTitulo").innerHTML = positive ? "PARAB&Eacute;NS!" : "N&Atilde;O FOI DESSA VEZ";
    var participantNode = byId("resultadoLegadoParticipante");
    participantNode.textContent = participantName || "";
    participantNode.style.display = participantName ? "block" : "none";
    byId("resultadoLegadoPremio").innerHTML = escapeHtml(prize.nome || "Resultado");
    var description = prize.descricao || (positive ? "" : "Uma nova chance vem por ai.");
    var descriptionNode = byId("resultadoLegadoDescricao");
    descriptionNode.innerHTML = escapeHtml(description);
    descriptionNode.style.display = description ? "block" : "none";
    overlay.style.display = "block";
    window.clearTimeout(state.resultTimer);
    state.resultTimer = window.setTimeout(function () {
      overlay.style.display = "none";
      participantNode.textContent = "";
      state.activeResultId = "";
      state.participantName = "";
      state.resultTimer = 0;
      if (onFinished) onFinished();
    }, RESULT_DISPLAY_MS);
  }

  function synchronizedStartAt(event) {
    var startAt = Number(event && event.iniciarEm);
    if (!isFinite(startAt) || startAt <= 0) return 0;
    var serverReceivedAt = Number(event.servidorRecebeuEm);
    var serverNow = Number(event.servidorAgora);
    var sentAt = Number(event.clienteEnviadoEm);
    var receivedAt = Number(event.clienteRecebidoEm);
    var clockDifference = 0;
    if (isFinite(serverReceivedAt) && serverReceivedAt > 0 && isFinite(serverNow) && serverNow >= serverReceivedAt && isFinite(sentAt) && isFinite(receivedAt) && receivedAt >= sentAt) {
      clockDifference = ((serverReceivedAt - sentAt) + (serverNow - receivedAt)) / 2;
    } else if (isFinite(serverNow) && serverNow > 0 && isFinite(sentAt) && isFinite(receivedAt) && receivedAt >= sentAt) {
      clockDifference = serverNow - ((sentAt + receivedAt) / 2);
    }
    return startAt - clockDifference;
  }

  function synchronizedDelay(event) {
    return Math.max(0, Math.min(10000, Math.round(synchronizedStartAt(event) - new Date().getTime())));
  }

  function runEvent(event, participantName) {
    if (!event || !event.premio || !event.perfil || (state.spinning && !managedRelay)) return;
    state.activeResultId = String(event.idEvento || event.idGiro || "");
    state.participantName = participantName || "";
    state.spinGeneration += 1;
    window.clearTimeout(state.startTimer);
    window.clearTimeout(state.resultTimer);
    state.resultTimer = 0;
    var previousResult = byId("resultadoLegado");
    if (previousResult) previousResult.style.display = "none";
    var previousParticipant = byId("resultadoLegadoParticipante");
    if (previousParticipant) previousParticipant.textContent = "";
    function start() {
      if (event.premios && event.premios.length >= 2) state.config.premios = event.premios;
      state.config.roleta = state.config.roleta || {};
      if (Number(event.duracaoGiroMs) >= 2000) state.config.roleta.duracaoGiroMs = Number(event.duracaoGiroMs);
      if (Number(event.voltasMinimas) >= 2) state.config.roleta.voltasMinimas = Number(event.voltasMinimas);
      state.angle = 0;
      var selected = event.premio;
      if (managedRelay && state.brandConfig) {
        state.config.empresa = state.brandConfig;
        applyConfig(event.perfil, state.config);
      } else drawWheel(state.angle);
      state.spinning = true;
      var delay = synchronizedDelay(event);
      if (delay > 0) setStatus("Giro sincronizado - " + escapeHtml(state.profile), true);
      state.startTimer = window.setTimeout(function () {
        stopAudio("audioVitoria");
        stopAudio("audioDerrota");
        playAudio("audioGiro");
        animateSpin(selected, function () {
          stopAudio("audioGiro");
          playAudio(selected.positivo === false ? "audioDerrota" : "audioVitoria");
          state.spinning = false;
          // O Corporate Screen oculta o receptor ao receber FINISHED. Avisa
          // somente depois de exibir o resultado completo na TV.
          showResult(selected, function () { notifyPlayback("FINISHED", event); }, state.participantName);
        }, function () { notifyPlayback("STARTED", event); });
      }, delay);
    }
    if (String(event.perfil) === String(state.profile) || (event.premios && event.premios.length >= 2)) { state.profile = String(event.perfil); return start(); }
    request("perfilPublico", { nome: event.perfil }, function (error, payload) {
      if (error || !payload.dados || !payload.dados.config) return;
      applyConfig(payload.dados.nome || event.perfil, payload.dados.config);
      start();
    });
  }

  function rememberEvent(id) {
    state.lastEventId = String(id || "");
    try { window.localStorage.setItem("korax_rewards_evento_tela_legacy_v1", state.lastEventId); } catch (error) {}
  }

  function restoreEvent() {
    try { state.lastEventId = window.localStorage.getItem("korax_rewards_evento_tela_legacy_v1") || ""; } catch (error) {}
  }

  function poll() {
    window.clearTimeout(state.pollTimer);
    var generation = ++state.pollGeneration;
    var requestedAt = new Date().getTime();
    request("ultimoGiro", { perfil: query.perfil || "" }, function (error, payload) {
      if (error) {
        setStatus("Reconectando a roleta...", false);
      } else {
        setStatus("Tela conectada - " + escapeHtml(state.profile), true);
        var event = payload.dados;
        var eventId = event && String(event.idEvento || event.idGiro || "");
        if (event && eventId && eventId !== state.lastEventId) {
          var createdAt = Date.parse(event.criadoEm || "");
          var age = (Number(payload.servidorAgora) || new Date().getTime()) - createdAt;
          event.servidorRecebeuEm = Number(payload.servidorRecebeuEm) || 0;
          event.servidorAgora = Number(payload.servidorAgora) || 0;
          event.clienteEnviadoEm = requestedAt;
          event.clienteRecebidoEm = new Date().getTime();
          rememberEvent(eventId);
          if (!isNaN(createdAt) && age >= -30000 && age <= EVENT_WINDOW_MS) runEvent(event);
        }
      }
      if (generation === state.pollGeneration) state.pollTimer = window.setTimeout(poll, POLL_INTERVAL_MS);
    });
  }

  function receiveCorporateScreenWake(event) {
    if (!event || event.origin !== PARENT_ORIGIN || event.source !== window.parent) return;
    var data = event.data;
    if (managedRelay && data && data.type === "CORPORATE_SCREEN_ROULETTE_PING") { notifyReady(); return; }
    if (managedRelay && data && data.type === "CORPORATE_SCREEN_ROULETTE_HIDE") {
      state.spinGeneration += 1;
      window.clearTimeout(state.startTimer);
      window.clearTimeout(state.resultTimer);
      state.resultTimer = 0;
      state.spinning = false;
      state.activeResultId = "";
      state.participantName = "";
      var visibleResult = byId("resultadoLegado");
      if (visibleResult) visibleResult.style.display = "none";
      var visibleParticipant = byId("resultadoLegadoParticipante");
      if (visibleParticipant) visibleParticipant.textContent = "";
      stopAudio("audioGiro"); stopAudio("audioVitoria"); stopAudio("audioDerrota");
      return;
    }
    if (!data || data.type !== "CORPORATE_SCREEN_ROULETTE_WAKE" || !/^[A-Za-z0-9_-]{16,160}$/.test(String(data.eventId || ""))) return;
    if (!state.config) { state.pendingWake = event; return; }
    if (data.event && typeof data.event === "object") {
      var eventId = String(data.event.idEvento || data.event.idGiro || "");
      var createdAt = Date.parse(data.event.criadoEm || "");
      var age = new Date().getTime() - createdAt;
      if (eventId === data.eventId && !isNaN(createdAt) && age >= -30000 && age <= EVENT_WINDOW_MS) {
        var participantName = typeof data.event.nomeParticipante === "string" ? data.event.nomeParticipante.slice(0, 60) : "";
        if (eventId === state.activeResultId && participantName) {
          state.participantName = participantName;
          var result = byId("resultadoLegado");
          var participant = byId("resultadoLegadoParticipante");
          if (participant && result && result.style.display === "block") {
            participant.textContent = participantName;
            participant.style.display = "block";
          }
          return;
        }
        if (eventId === state.lastEventId) return;
        rememberEvent(eventId);
        runEvent(data.event, participantName);
        return;
      }
    }
    if (!managedRelay) poll();
  }

  function notifyReady() {
    if (!managedRelay || !state.config) return;
    window.parent.postMessage({ type: "CORPORATE_SCREEN_ROULETTE_READY" }, PARENT_ORIGIN);
  }

  function notifyPlayback(phase, event) {
    if (!managedRelay) return;
    window.parent.postMessage({ type: "CORPORATE_SCREEN_ROULETTE_" + phase, eventId: String(event.idEvento || event.idGiro || "") }, PARENT_ORIGIN);
  }

  function flushPendingWake() {
    if (!state.pendingWake) return;
    var event = state.pendingWake;
    state.pendingWake = null;
    receiveCorporateScreenWake(event);
  }

  function loadInitialConfig() {
    setStatus("Conectando a roleta...", false);
    request("configAtivo", {}, function (error, payload) {
      if (error || !payload.dados || !payload.dados.config) {
        applyConfig("Roleta Comercial", window.CONFIG_PADRAO || {});
        setStatus("Reconectando a roleta...", false);
        restoreEvent();
        flushPendingWake();
        poll();
        return;
      }
      applyConfig(payload.dados.nome || "Roleta Comercial", payload.dados.config);
      restoreEvent();
      flushPendingWake();
      poll();
    });
  }

  function start() {
    prepareLayout();
    if (!managedRelay) prepareFullscreen();
    prepareAudio();
    if (window.addEventListener) window.addEventListener("message", receiveCorporateScreenWake, false);
    else if (window.attachEvent) window.attachEvent("onmessage", receiveCorporateScreenWake);
    if (managedRelay) {
      applyConfig("Roleta Comercial", window.CONFIG_PADRAO || {});
      setStatus("Pronta para o giro", true);
      notifyReady();
      // O visual é preparado uma única vez em segundo plano. READY e os
      // eventos oficiais não aguardam esta resposta do Google.
      request("configAtivo", {}, function (error, payload) {
        if (error || !payload.dados || !payload.dados.config) return;
        state.brandConfig = payload.dados.config.empresa || {};
        if (!state.spinning && !state.lastEventId) applyConfig(payload.dados.nome, payload.dados.config);
      });
      return;
    }
    loadInitialConfig();
  }

  if (document.readyState === "loading") {
    if (document.addEventListener) document.addEventListener("DOMContentLoaded", start, false);
    else window.attachEvent("onload", start);
  } else start();
}());
