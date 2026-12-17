/* =====================================================================
   script.js · Rincón de Relajación
   Módulos: 0 Utilidades · 1 Audio compartido · 2 Tema · 3 Respiración
            4 Sonidos ambiente · 5 Imágenes con respaldo · 6 Avisos multimedia
   ===================================================================== */
'use strict';

/* ============ 0. UTILIDADES ============ */
const $  = (selector, contexto = document) => contexto.querySelector(selector);
const $$ = (selector, contexto = document) => Array.from(contexto.querySelectorAll(selector));

// localStorage puede estar bloqueado (modo privado): se envuelve en try/catch
function leerAlmacen(clave) {
  try { return localStorage.getItem(clave); } catch { return null; }
}
function guardarAlmacen(clave, valor) {
  try { localStorage.setItem(clave, valor); } catch { /* sin almacenamiento: se ignora */ }
}

/* ============ 1. WEB AUDIO API (contexto compartido) ============ */
// Un único AudioContext para señales de respiración y sonidos de respaldo.
// Se crea de forma perezosa, dentro de un gesto del usuario (requisito de los navegadores).
let contextoAudio = null;
function obtenerContextoAudio() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;                       // navegador sin Web Audio
  if (!contextoAudio) contextoAudio = new AudioCtx();
  if (contextoAudio.state === 'suspended') contextoAudio.resume();
  return contextoAudio;
}

// Tono suave con envolvente (sube y baja sin "clic")
function tono(frecuencia, { retraso = 0, duracion = 0.8, volumen = 0.12 } = {}) {
  const ctx = obtenerContextoAudio();
  if (!ctx) return;
  const t0 = ctx.currentTime + retraso;
  const osc = ctx.createOscillator();
  const ganancia = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = frecuencia;
  ganancia.gain.setValueAtTime(0.0001, t0);
  ganancia.gain.exponentialRampToValueAtTime(volumen, t0 + 0.1);
  ganancia.gain.exponentialRampToValueAtTime(0.0001, t0 + duracion);
  osc.connect(ganancia).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duracion + 0.05);
}

/* ============ 2. TEMA DÍA / NOCHE ============ */
function iniciarTema() {
  const boton = $('#btn-tema');
  if (!boton) return;

  const aplicar = (tema) => {
    document.documentElement.dataset.tema = tema;
    boton.setAttribute('aria-pressed', String(tema === 'noche'));   // estado ARIA
  };

  // Prioridad: elección guardada → preferencia del sistema → día
  const guardado = leerAlmacen('rincon-tema');
  const prefiereOscuro = window.matchMedia('(prefers-color-scheme: dark)').matches;
  aplicar(guardado || (prefiereOscuro ? 'noche' : 'dia'));

  boton.addEventListener('click', () => {
    const nuevo = document.documentElement.dataset.tema === 'noche' ? 'dia' : 'noche';
    aplicar(nuevo);
    guardarAlmacen('rincon-tema', nuevo);
  });
}

/* ============ 3. RESPIRACIÓN GUIADA ============ */
const ESCALA_LLENO = 1;      // círculo grande = pulmones llenos
const ESCALA_VACIO = 0.55;   // círculo pequeño = pulmones vacíos

// Cada técnica es una lista de fases. "segundos" controla la duración y
// "escala" el tamaño al que debe llegar el círculo al terminar la fase.
const TECNICAS = {
  coherente: {
    fases: [
      { id: 'inhala', etiqueta: 'Inhala',  guia: 'Inhala suavemente por la nariz.',        segundos: 5, escala: ESCALA_LLENO, tono: 392 },
      { id: 'exhala', etiqueta: 'Exhala',  guia: 'Exhala despacio, sin forzar.',            segundos: 5, escala: ESCALA_VACIO, tono: 294 }
    ]
  },
  caja: {
    fases: [
      { id: 'inhala',  etiqueta: 'Inhala',  guia: 'Inhala por la nariz.',                    segundos: 4, escala: ESCALA_LLENO, tono: 392 },
      { id: 'sostén1', etiqueta: 'Sostén',  guia: 'Sostén el aire con calma.',               segundos: 4, escala: ESCALA_LLENO, tono: 349 },
      { id: 'exhala',  etiqueta: 'Exhala',  guia: 'Exhala despacio por la boca.',            segundos: 4, escala: ESCALA_VACIO, tono: 294 },
      { id: 'pausa',   etiqueta: 'Pausa',   guia: 'Pausa con los pulmones vacíos.',          segundos: 4, escala: ESCALA_VACIO, tono: 262 }
    ]
  },
  '478': {
    fases: [
      { id: 'inhala',  etiqueta: 'Inhala',  guia: 'Inhala en silencio por la nariz.',        segundos: 4, escala: ESCALA_LLENO, tono: 392 },
      { id: 'sostén1', etiqueta: 'Sostén',  guia: 'Sostén el aire sin tensión.',             segundos: 7, escala: ESCALA_LLENO, tono: 349 },
      { id: 'exhala',  etiqueta: 'Exhala',  guia: 'Exhala larga y suave por la boca.',       segundos: 8, escala: ESCALA_VACIO, tono: 294 }
    ]
  }
};

function iniciarRespiracion() {
  const circulo = $('#breath-circle');
  if (!circulo) return;

  // Referencias al DOM
  const etiqueta    = $('#breath-label');
  const cuenta      = $('#breath-count');
  const barra       = $('#breath-progress-bar');
  const cicloEl     = $('#breath-cycle');
  const estadoEl    = $('#breath-status');       // región aria-live
  const btnIniciar  = $('#btn-iniciar');
  const btnReiniciar = $('#btn-reiniciar');
  const selCiclos   = $('#ciclos');
  const chkSonido   = $('#senal-sonora');
  const radios      = $$('input[name="tecnica"]');

  // Estado de la sesión
  const estado = {
    tecnica: 'coherente',
    ciclosTotales: Number(selCiclos.value),
    ciclo: 0,
    indiceFase: 0,
    corriendo: false,
    pausado: false,
    finFase: 0,            // marca de tiempo (performance.now) en que termina la fase
    duracionFaseMs: 0,
    restanteMs: 0,         // tiempo que faltaba al pausar
    temporizador: null
  };

  const fasesActuales = () => TECNICAS[estado.tecnica].fases;
  const faseActual = () => fasesActuales()[estado.indiceFase];

  /* --- Círculo: cambia su escala con una transición CSS de la duración de la fase --- */
  function fijarCirculo(escala, duracionMs) {
    circulo.style.transitionDuration = `${duracionMs}ms`;
    circulo.style.setProperty('--escala', escala);
    circulo.dataset.nivel = escala > 0.8 ? 'lleno' : 'vacio';
  }

  // Lee la escala real en pantalla (para "congelar" el círculo al pausar)
  function escalaActual() {
    const transformacion = getComputedStyle(circulo).transform;
    if (!transformacion || transformacion === 'none') return ESCALA_VACIO;
    return new DOMMatrix(transformacion).a;
  }

  /* --- Señales sonoras (solo si la casilla está marcada) --- */
  function senal(frecuencia) {
    if (chkSonido.checked) tono(frecuencia);
  }
  function campana() {
    if (!chkSonido.checked) return;
    tono(523, { duracion: 1.2 });
    tono(659, { retraso: 0.25, duracion: 1.4 });
  }

  /* --- Interfaz --- */
  function actualizarCiclo() {
    cicloEl.textContent = `Ciclo ${estado.ciclo} de ${estado.ciclosTotales}`;
  }

  function actualizarCuenta(restanteMs) {
    cuenta.textContent = Math.max(1, Math.ceil(restanteMs / 1000));
    const avance = 1 - restanteMs / estado.duracionFaseMs;
    barra.style.width = `${Math.min(100, Math.max(0, avance * 100))}%`;
  }

  /* --- Núcleo: máquina de fases --- */
  function iniciarFase() {
    const fase = faseActual();
    estado.duracionFaseMs = fase.segundos * 1000;
    estado.finFase = performance.now() + estado.duracionFaseMs;

    circulo.dataset.fase = fase.id;
    fijarCirculo(fase.escala, estado.duracionFaseMs);
    etiqueta.textContent = fase.etiqueta;
    estadoEl.textContent = fase.guia;          // se anuncia a lectores de pantalla
    actualizarCuenta(estado.duracionFaseMs);
    senal(fase.tono);
  }

  function siguienteFase() {
    estado.indiceFase += 1;
    if (estado.indiceFase >= fasesActuales().length) {
      if (estado.ciclo >= estado.ciclosTotales) { terminar(); return; }
      estado.ciclo += 1;
      estado.indiceFase = 0;
      actualizarCiclo();
    }
    iniciarFase();
  }

  // Se ejecuta cada 100 ms; calcula con marcas de tiempo, así no se desfasa
  function tick() {
    const restante = estado.finFase - performance.now();
    if (restante <= 0) { siguienteFase(); return; }
    actualizarCuenta(restante);
  }

  /* --- Acciones de la sesión --- */
  function comenzar() {
    estado.ciclo = 1;
    estado.indiceFase = 0;
    estado.corriendo = true;
    estado.pausado = false;
    barra.style.width = '0%';
    btnIniciar.textContent = 'Pausar';
    actualizarCiclo();
    iniciarFase();
    estado.temporizador = setInterval(tick, 100);
  }

  function pausar() {
    clearInterval(estado.temporizador);
    estado.restanteMs = Math.max(0, estado.finFase - performance.now());
    estado.pausado = true;

    // Congela el círculo en su tamaño actual
    const actual = escalaActual();
    circulo.style.transitionDuration = '0ms';
    circulo.style.setProperty('--escala', actual);

    btnIniciar.textContent = 'Reanudar';
    estadoEl.textContent = 'En pausa. Respira a tu propio ritmo.';
  }

  function reanudar() {
    estado.pausado = false;
    estado.finFase = performance.now() + estado.restanteMs;

    void circulo.offsetWidth;   // fuerza un reflow para que la transición vuelva a arrancar
    fijarCirculo(faseActual().escala, estado.restanteMs);

    btnIniciar.textContent = 'Pausar';
    estadoEl.textContent = faseActual().guia;
    estado.temporizador = setInterval(tick, 100);
  }

  function terminar() {
    clearInterval(estado.temporizador);
    estado.corriendo = false;
    estado.pausado = false;
    circulo.dataset.fase = 'reposo';
    fijarCirculo(ESCALA_VACIO, 1500);
    etiqueta.textContent = 'Listo';
    cuenta.textContent = '✓';
    barra.style.width = '100%';
    estadoEl.textContent = 'Sesión completada. Nota cómo se siente tu cuerpo ahora.';
    btnIniciar.textContent = 'Iniciar de nuevo';
    campana();
  }

  function reiniciar() {
    clearInterval(estado.temporizador);
    estado.corriendo = false;
    estado.pausado = false;
    estado.ciclo = 0;
    estado.indiceFase = 0;
    circulo.dataset.fase = 'reposo';
    fijarCirculo(ESCALA_VACIO, 800);
    etiqueta.textContent = 'Listo';
    cuenta.textContent = '—';
    barra.style.width = '0%';
    actualizarCiclo();
    estadoEl.textContent = 'Pulsa «Iniciar» cuando quieras comenzar.';
    btnIniciar.textContent = 'Iniciar';
  }

  /* --- Eventos --- */
  btnIniciar.addEventListener('click', () => {
    if (!estado.corriendo) comenzar();
    else if (estado.pausado) reanudar();
    else pausar();
  });
  btnReiniciar.addEventListener('click', reiniciar);

  radios.forEach((radio) => {
    radio.addEventListener('change', () => {
      estado.tecnica = radio.value;
      reiniciar();
    });
  });

  selCiclos.addEventListener('change', () => {
    estado.ciclosTotales = Number(selCiclos.value);
    reiniciar();
  });

  // Al activar la señal sonora se crea el AudioContext dentro de un gesto del usuario
  chkSonido.addEventListener('change', () => {
    if (chkSonido.checked) obtenerContextoAudio();
  });

  reiniciar();   // estado inicial
}

/* ============ 4. SONIDOS AMBIENTE (archivo .mp3 con respaldo Web Audio) ============ */

// Perfiles del sonido sintético que se usa si el .mp3 no existe o no se puede reproducir
const PERFILES_SINTETICOS = {
  lluvia: { ruido: 'blanco', filtros: [{ tipo: 'highpass', f: 900 }, { tipo: 'lowpass', f: 9000 }], ganancia: 0.35 },
  olas:   { ruido: 'marron', filtros: [{ tipo: 'lowpass', f: 700 }], ganancia: 1.2, lfo: { frecuencia: 0.1, profundidad: 0.5 } },
  bosque: { ruido: 'blanco', filtros: [{ tipo: 'bandpass', f: 1100, q: 0.6 }], ganancia: 0.4, lfo: { frecuencia: 0.06, profundidad: 0.3 } }
};

// Genera 4 s de ruido blanco o "marrón" (graves, tipo oleaje) para repetir en bucle
function crearBufferRuido(ctx, tipo) {
  const largo = ctx.sampleRate * 4;
  const buffer = ctx.createBuffer(1, largo, ctx.sampleRate);
  const datos = buffer.getChannelData(0);
  let ultimo = 0;
  for (let i = 0; i < largo; i++) {
    const blanco = Math.random() * 2 - 1;
    if (tipo === 'marron') {
      ultimo = (ultimo + 0.02 * blanco) / 1.02;
      datos[i] = ultimo * 3.5;
    } else {
      datos[i] = blanco;
    }
  }
  // Fundidos de 30 ms en los extremos para evitar un "clic" al repetir el bucle
  const fundido = Math.floor(ctx.sampleRate * 0.03);
  for (let i = 0; i < fundido; i++) {
    const factor = i / fundido;
    datos[i] *= factor;
    datos[largo - 1 - i] *= factor;
  }
  return buffer;
}

class SonidoAmbiente {
  constructor(id, rutaArchivo) {
    this.id = id;
    this.ruta = rutaArchivo;    // p. ej. "assets/audio/lluvia.mp3"
    this.volumen = 0.5;
    this.activo = false;
    this.cargando = false;
    this.modo = null;           // 'archivo' | 'sintetico' | 'error'
    this.audio = null;          // <audio> en memoria
    this.nodos = null;          // nodos de Web Audio (respaldo)
  }

  async iniciar() {
    if (this.cargando) return this.modo;
    this.cargando = true;
    this.activo = true;
    try {
      if (!this.audio) {
        this.audio = new Audio(this.ruta);
        this.audio.loop = true;
      }
      this.audio.volume = this.volumen;
      await this.audio.play();               // 1.º intento: archivo real
      this.modo = 'archivo';
    } catch {
      if (this.activo) this.iniciarSintetico();   // 2.º intento: respaldo con Web Audio API
    } finally {
      this.cargando = false;
    }
    return this.modo;
  }

  iniciarSintetico() {
    const ctx = obtenerContextoAudio();
    const perfil = PERFILES_SINTETICOS[this.id];
    if (!ctx || !perfil) { this.activo = false; this.modo = 'error'; return; }

    // fuente de ruido → filtros → ganancia del perfil → volumen del usuario → salida
    const fuente = ctx.createBufferSource();
    fuente.buffer = crearBufferRuido(ctx, perfil.ruido);
    fuente.loop = true;

    let ultimo = fuente;
    perfil.filtros.forEach((cfg) => {
      const filtro = ctx.createBiquadFilter();
      filtro.type = cfg.tipo;
      filtro.frequency.value = cfg.f;
      if (cfg.q) filtro.Q.value = cfg.q;
      ultimo.connect(filtro);
      ultimo = filtro;
    });

    const salida = ctx.createGain();
    salida.gain.value = perfil.ganancia;
    const volumen = ctx.createGain();
    volumen.gain.value = this.volumen;
    ultimo.connect(salida).connect(volumen).connect(ctx.destination);

    // LFO: oscilador lento que "respira" la ganancia (oleaje, ráfagas de viento)
    let lfo = null;
    if (perfil.lfo) {
      lfo = ctx.createOscillator();
      lfo.frequency.value = perfil.lfo.frecuencia;
      const profundidad = ctx.createGain();
      profundidad.gain.value = perfil.ganancia * perfil.lfo.profundidad;
      lfo.connect(profundidad).connect(salida.gain);
      lfo.start();
    }

    fuente.start();
    this.nodos = { ctx, fuente, volumen, lfo };
    this.modo = 'sintetico';
  }

  detener() {
    this.activo = false;
    if (this.audio) this.audio.pause();
    if (this.nodos) {
      try { this.nodos.fuente.stop(); if (this.nodos.lfo) this.nodos.lfo.stop(); } catch { /* ya detenido */ }
      this.nodos.volumen.disconnect();
      this.nodos = null;
    }
    this.modo = null;
  }

  fijarVolumen(valor) {
    this.volumen = valor;
    if (this.audio) this.audio.volume = valor;
    if (this.nodos) this.nodos.volumen.gain.setTargetAtTime(valor, this.nodos.ctx.currentTime, 0.05);
  }
}

function iniciarSonidosAmbiente() {
  const tarjetas = $$('.sound-card');
  if (!tarjetas.length) return;

  const canales = tarjetas.map((tarjeta) => {
    const canal = new SonidoAmbiente(tarjeta.dataset.sonido, tarjeta.dataset.src);
    const boton = $('.sound-toggle', tarjeta);
    const rango = $('input[type="range"]', tarjeta);
    const estadoEl = $('.sound-status', tarjeta);
    const nombre = tarjeta.dataset.nombre;

    canal.fijarVolumen(rango.value / 100);

    // Refleja el estado del canal en el botón y en el texto de estado
    const pintar = () => {
      boton.textContent = `${canal.activo ? 'Detener' : 'Reproducir'} ${nombre}`;
      if (canal.modo === 'error') estadoEl.textContent = 'No se pudo reproducir: falta el archivo y este navegador no admite Web Audio.';
      else if (!canal.activo) estadoEl.textContent = '';
      else if (canal.modo === 'sintetico') estadoEl.textContent = `Sonido de respaldo activo (no se encontró ${tarjeta.dataset.src}).`;
      else estadoEl.textContent = 'Reproduciendo en bucle.';
    };

    boton.addEventListener('click', async () => {
      if (canal.activo) canal.detener();
      else await canal.iniciar();
      pintar();
    });
    rango.addEventListener('input', () => canal.fijarVolumen(rango.value / 100));

    pintar();
    return { canal, pintar };
  });

  const btnTodos = $('#btn-detener-sonidos');
  if (btnTodos) {
    btnTodos.addEventListener('click', () => {
      canales.forEach(({ canal, pintar }) => { canal.detener(); pintar(); });
    });
  }
}

/* ============ 5. IMÁGENES CON RESPALDO ============ */
// Si una ilustración de assets/img/ aún no existe, se muestra un recuadro suave
// con la descripción (alt) para que la página no se vea rota.
function mostrarRespaldoImagen(img) {
  const caja = document.createElement('div');
  caja.className = 'img-respaldo';
  caja.setAttribute('role', 'img');
  caja.setAttribute('aria-label', img.alt);

  const titulo = document.createElement('span');
  titulo.textContent = 'Ilustración pendiente';
  const ruta = document.createElement('small');
  ruta.textContent = img.getAttribute('src');

  caja.append(titulo, ruta);
  img.replaceWith(caja);
}

function iniciarImagenesConRespaldo() {
  $$('.guide-figure img').forEach((img) => {
    // Imagen "sonda": detecta el fallo sin depender del momento en que cargó la original
    const sonda = new Image();
    sonda.onerror = () => mostrarRespaldoImagen(img);
    sonda.src = img.getAttribute('src');
  });
}

/* ============ 6. AVISOS DE MULTIMEDIA AUSENTE ============ */
// El evento "error" de <source> no burbujea, pero sí se captura en el <video>/<audio>
function iniciarAvisosMultimedia() {
  $$('.media-card video, .media-card audio').forEach((medio) => {
    const aviso = medio.closest('.media-card').querySelector('.media-aviso');
    if (!aviso) return;
    medio.addEventListener('error', () => { aviso.hidden = false; }, true);
  });
}

/* ============ INICIO ============ */
// El script se carga con "defer": el DOM ya está listo al ejecutarse
const anio = $('#anio');
if (anio) anio.textContent = new Date().getFullYear();

iniciarTema();
iniciarRespiracion();
iniciarSonidosAmbiente();
iniciarImagenesConRespaldo();
iniciarAvisosMultimedia();
