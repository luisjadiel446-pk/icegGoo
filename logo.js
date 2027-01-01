/* El iceberg del icono, en tres dimensiones: gira, flota y lleva una luz en órbita. Sin esto se ve el dibujo quieto. */
(() => {
  "use strict";
  const lienzo = document.getElementById("logo"), escena = document.getElementById("escena");
  const g = lienzo.getContext("2d");
  if (!g) return;
  const quieto = matchMedia("(prefers-reduced-motion: reduce)");
  const { sin, cos, PI, hypot, max, min } = Math, VUELTA = PI * 2;

  /* Un cristal es una pila de anillos de puntos; un anillo de un solo punto es un vértice. */
  const anillo = (n, radio, alto, giro, dx = 0, dz = 0, irregular = 0) => Array.from({ length: n }, (_, i) => {
    const a = giro + i / n * VUELTA, r = radio * (1 + irregular * sin(i * 2.4 + giro * 7));
    return [dx + cos(a) * r, alto + irregular * radio * .22 * cos(i * 1.9 + 1), dz + sin(a) * r];
  });
  const cristal = (anillos, tapas) => {
    const caras = [];
    for (let k = 0; k + 1 < anillos.length; k++) {
      const a = anillos[k], b = anillos[k + 1], n = max(a.length, b.length);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (b.length === 1) caras.push([a[i], a[j], b[0]]);
        else if (a.length === 1) caras.push([a[0], b[j], b[i]]);
        else caras.push([a[i], a[j], b[i]], [a[j], b[j], b[i]]);
      }
    }
    if (tapas) caras.push([...anillos[0]].reverse());
    const puntos = anillos.flat(), centro = [0, 1, 2].map((e) => puntos.reduce((s, p) => s + p[e], 0) / puntos.length);
    return { caras, centro };
  };
  const PUNTA = [
    cristal([anillo(6, 41, 4, .25, 0, 0, .09), anillo(6, 22, 27, .75, 1, 0, .12), [[2, 60, 0]]], true),
    cristal([anillo(5, 17, 5, .1, -25, 9), [[-25, 34, 8]]], true),
  ];
  const FONDO = [cristal([[[3, -72, 0]], anillo(6, 27, -32, .6, 1, 0, .1), anillo(6, 47, -5, .2, 0, 0, .05)], false)];
  FONDO[0].caras.push(anillo(6, 47, -5, .2, 0, 0, .05));
  const TROZO = [cristal([[[0, -9, 0]], anillo(5, 4.6, 0, .3), [[1, 9, 0]]], false)];
  const FRIO = { sombra: [3, 105, 161], medio: [34, 211, 238], luz: [214, 251, 255], borde: "190,247,255" };
  const LILA = { sombra: [76, 29, 149], medio: [168, 85, 247], luz: [240, 214, 255], borde: "226,190,255" };

  const mezcla = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const tono = (c, n) => n < .5 ? mezcla(c.sombra, c.medio, n * 2) : mezcla(c.medio, c.luz, (n - .5) * 2);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const rumbo = (...v) => v.map((x) => x / hypot(...v)), ARRIBA = rumbo(-.5, .62, .75), ABAJO = rumbo(-.55, -.12, .85);

  let ancho = 0, u = 1, cx = 0, cy = 0, inclina = 0, ladea = 0, metaX = 0, metaY = 0;
  function medir() {
    const caja = lienzo.getBoundingClientRect(), densidad = min(devicePixelRatio || 1, 2);
    ancho = lienzo.clientWidth || caja.width;
    lienzo.width = lienzo.height = Math.round(ancho * densidad);
    g.setTransform(densidad, 0, 0, densidad, 0, 0);
    u = ancho / 204; cx = ancho * .5; cy = ancho * .5;
  }
  /* Gira alrededor del eje vertical, inclina hacia quien mira y proyecta. */
  function girar(p, giro, cabeceo) {
    const x = p[0] * cos(giro) + p[2] * sin(giro), z = p[2] * cos(giro) - p[0] * sin(giro);
    return [x, p[1] * cos(cabeceo) - z * sin(cabeceo), z * cos(cabeceo) + p[1] * sin(cabeceo)];
  }
  const ver = (p) => { const f = 420 / (420 - p[2]); return [cx + p[0] * f * u, cy - p[1] * f * u]; };

  function dibujar(piezas, color, giro, cabeceo, sube, fuerza, ver2 = ver, fino = 1) {
    const atras = [], frente = [], LUZ = color === LILA ? ABAJO : ARRIBA;
    for (const pieza of piezas) for (const cara of pieza.caras) {
      const v = cara.map((p) => { const q = girar(p, giro, cabeceo); q[1] += sube; return q; });
      const a = v[1].map((x, i) => x - v[0][i]), b = v[2].map((x, i) => x - v[0][i]);
      let n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const largo = hypot(...n) || 1, medio = [0, 1, 2].map((e) => v.reduce((s, p) => s + p[e], 0) / v.length);
      const centro = girar(pieza.centro, giro, cabeceo); centro[1] += sube;
      const fuera = n[0] * (medio[0] - centro[0]) + n[1] * (medio[1] - centro[1]) + n[2] * (medio[2] - centro[2]) < 0 ? -1 : 1;
      n = n.map((x) => x / largo * fuera);
      (n[2] > 0 ? frente : atras).push({ v, n, z: medio[2] });
    }
    const pintar = (c, delante) => {
      const p = c.v.map(ver2), luz = max(0, c.n[0] * LUZ[0] + c.n[1] * LUZ[1] + c.n[2] * LUZ[2]);
      const brillo = luz ** 9 * .75, n = min(1, .24 + luz * .62 + brillo * .45);
      const k = p.reduce((m, q, i) => q[1] < p[m][1] ? i : m, 0), o = p[(k + 1) % p.length], f = p[(k + 2) % p.length];
      const d = g.createLinearGradient(p[k][0], p[k][1], (o[0] + f[0]) / 2, (o[1] + f[1]) / 2);
      d.addColorStop(0, rgba(tono(color, min(1, n + .22)), (delante ? .93 : .5) * fuerza));
      d.addColorStop(1, rgba(tono(color, max(0, n - .14)), (delante ? .74 : .34) * fuerza));
      g.beginPath(); p.forEach((q, i) => i ? g.lineTo(...q) : g.moveTo(...q)); g.closePath();
      g.fillStyle = d; g.fill();
      g.strokeStyle = `rgba(${color.borde},${(delante ? .34 + luz * .5 : .2) * fuerza})`; g.lineWidth = max(.6, u * .42 * fino); g.lineJoin = "round"; g.stroke();
    };
    atras.sort((a, b) => a.z - b.z).forEach((c) => pintar(c, false));
    frente.sort((a, b) => a.z - b.z).forEach((c) => pintar(c, true));
  }
  function halo(x, y, r, color, a) {
    const d = g.createRadialGradient(x, y, 0, x, y, r);
    d.addColorStop(0, `rgba(${color},${a})`); d.addColorStop(.45, `rgba(${color},${a * .36})`); d.addColorStop(1, `rgba(${color},0)`);
    g.fillStyle = d; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const ORBITAS = [{ r: 92, alto: -20, tuerce: -.17, aplana: .33, ritmo: .5, desde: 0 }, { r: 82, alto: -6, tuerce: -.36, aplana: .3, ritmo: -.36, desde: 2.4 }];
  const enOrbita = (o, a) => {
    const x = cos(a) * o.r, y = -sin(a) * o.r * o.aplana;
    return [cx + (x * cos(o.tuerce) - y * sin(o.tuerce)) * u, cy + (x * sin(o.tuerce) + y * cos(o.tuerce) - o.alto) * u];
  };
  /* sin(a) positivo es la mitad de detrás: se dibuja antes que el hielo. */
  function orbita(o, t, detras, fuerza) {
    const cabeza = o.desde + t * o.ritmo, pasos = 120, sentido = o.ritmo < 0 ? -1 : 1;
    g.lineCap = "butt";
    for (let i = 0; i < pasos; i++) {
      const a = i / pasos * VUELTA, b = (i + 1.04) / pasos * VUELTA;
      if (sin((a + b) / 2) > 0 !== detras) continue;
      const cola = (((cabeza - a) * sentido) % VUELTA + VUELTA) % VUELTA, luz = max(0, 1 - cola / 2.3);
      g.beginPath(); g.moveTo(...enOrbita(o, a)); g.lineTo(...enOrbita(o, b));
      g.strokeStyle = `rgba(${luz > .6 ? "205,246,255" : "96,190,250"},${(.34 + luz * luz * .66) * fuerza * (detras ? .55 : 1)})`; g.lineWidth = u * (.65 + luz * 1.5); g.stroke();
    }
    if (sin(cabeza) > 0 === detras) { const [x, y] = enOrbita(o, cabeza); halo(x, y, u * 9, "150,235,255", .9 * fuerza); g.fillStyle = `rgba(255,255,255,${fuerza})`; g.beginPath(); g.arc(x, y, u * 1.5, 0, VUELTA); g.fill(); }
  }
  const TROZOS = [[-90, -28, .8, 0], [-46, -66, 1.7, 1.3], [90, -5, 1.25, 2.1], [30, -84, 1, 3.4], [62, -46, .7, 4.2], [-72, -72, .6, 5]];

  function cuadro(t) {
    const llega = quieto.matches ? 1 : 1 - (1 - min(1, t / 1.5)) ** 4, giro = .35 + t * .32 + (1 - llega) * -2.2;
    ladea += (metaX - ladea) * .06; inclina += (metaY - inclina) * .06;
    const cabeceo = .2 + inclina, sube = sin(t * 1.05) * 2.4, late = .5 + .5 * sin(t * 1.4);
    g.clearRect(0, 0, ancho, ancho);
    g.globalCompositeOperation = "lighter";
    halo(cx, cy - 22 * u, 88 * u, "34,190,255", (.3 + late * .1) * llega); halo(cx, cy + 30 * u, 70 * u, "150,60,255", (.38 + (1 - late) * .1) * llega);
    g.globalCompositeOperation = "source-over";
    for (const o of ORBITAS) orbita(o, t, true, llega);
    TROZOS.forEach(([x, y, tam, f]) => {
      const dx = cx + (x + sin(t * .4 + f) * 3) * u, dy = cy - (y + sin(t * .8 + f) * 4) * u;
      dibujar(TROZO, FRIO, t * .6 + f, .3 + f, 0, .88 * llega, (p) => [dx + p[0] * tam * u, dy - p[1] * tam * u], .8);
    });
    dibujar(FONDO, LILA, giro + ladea, cabeceo, sube * .55 + 1 - (1 - llega) * 46, llega);
    g.globalCompositeOperation = "lighter"; halo(cx, cy + (3 - sube) * u, 40 * u, "120,225,255", (.34 + late * .2) * llega); g.globalCompositeOperation = "source-over";
    dibujar(PUNTA, FRIO, giro + ladea, cabeceo, sube * 1.3 + 3 + (1 - llega) * 46, llega);
    for (const o of ORBITAS) orbita(o, t, false, llega);
  }

  let pedido = 0, antes = 0, tiempo = 0, aLaVista = true;
  const paso = (ahora) => { pedido = 0; tiempo += min(.05, (ahora - (antes || ahora)) / 1000); antes = ahora; cuadro(tiempo); seguir(); };
  const seguir = () => { if (!pedido && aLaVista && !document.hidden && !quieto.matches) pedido = requestAnimationFrame(paso); };
  const ajustar = () => { medir(); cuadro(quieto.matches ? 2 : tiempo); antes = 0; seguir(); };
  new ResizeObserver(ajustar).observe(lienzo);
  new IntersectionObserver(([e]) => { aLaVista = e.isIntersecting; antes = 0; seguir(); }).observe(lienzo);
  document.addEventListener("visibilitychange", () => { antes = 0; seguir(); });
  quieto.addEventListener("change", ajustar);
  addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; metaX = (e.clientX / innerWidth - .5) * .7; metaY = (e.clientY / innerHeight - .5) * .22; }, { passive: true });
  escena.classList.add("viva");
  ajustar();
})();
