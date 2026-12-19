/*
 * pdf.js — génère le carnet de suivi d'un animal en vrai fichier PDF (A4), à remettre au propriétaire.
 *
 * Contenu : en-tête avec photo, identité (naissance, race, parents, identification, propriétaire),
 * courbe de poids, tableau complet des pesées, carnet de santé complet, prochaines échéances et album photos.
 * Le document passe automatiquement sur plusieurs pages quand il y a beaucoup d'historique.
 *
 * Ce module est chargé à la demande (import dynamique) : la bibliothèque jsPDF n'alourdit donc pas
 * le démarrage de l'application. Tout se passe sur le téléphone, sans serveur.
 *
 * Particularité : les polices standard d'un PDF ne gèrent que les caractères latins (accents français
 * compris). Les emojis et symboles spéciaux sont donc retirés par clean().
 */
import { jsPDF } from "jspdf";

// Couleurs (RGB) de la charte LitterLog
const GREEN = [38, 75, 57];
const GREEN_SOFT = [236, 242, 236];
const INK = [38, 52, 43];
const MUTED = [120, 132, 122];
const LINE = [221, 228, 218];
const GOOD = [62, 112, 75];
const BAD = [168, 83, 62];

// Dimensions de la page A4 en millimètres
const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 14;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_H = 16;

const REPLACEMENTS = {
  "’": "'", "‘": "'", "“": '"', "”": '"', "–": "-", "—": "-", "…": "...", "œ": "oe", "Œ": "OE",
  "€": "EUR", "\u202f": " ", "×": "x",
};

// Garde uniquement les caractères que les polices PDF standard savent afficher
function clean(value) {
  return String(value ?? "").replace(/[^\u0020-\u00ff]/g, (char) => REPLACEMENTS[char] ?? "").trim();
}

const pad = (number) => String(number).padStart(2, "0");

// Date au format JJ/MM/AAAA (accepte « 2026-12-19 » ou une date-heure ISO)
function dateFr(value) {
  if (!value) return "-";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;
  const date = new Date(value);
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

const decimal = (number, digits = 1) => number.toFixed(digits).replace(".", ",");
const dayStart = (value) => new Date(`${String(value).slice(0, 10)}T00:00:00`).getTime();
const ageInDays = (birth, at) => Math.max(0, Math.round((dayStart(at) - dayStart(birth)) / 86_400_000));

// Découpe une image au format voulu (recadrage centré) et la renvoie en JPEG prêt pour le PDF
async function coverJpeg(blob, ratio, maxWidth) {
  const bitmap = await createImageBitmap(blob);
  let sw = bitmap.width;
  let sh = sw / ratio;
  if (sh > bitmap.height) { sh = bitmap.height; sw = sh * ratio; }
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(maxWidth, Math.round(sw));
  canvas.height = Math.round(canvas.width / ratio);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/*
 * Construit le PDF et renvoie { blob, fileName }.
 * data : { puppy, litter, breeder:{name,email}, owner:{name,email,phone}|null, collarName, speciesWord,
 *          weights (du plus ancien au plus récent), health (du plus ancien au plus récent),
 *          reminders, photos (blobs, la plus récente d'abord), healthLabels, reminderLabels }
 */
export async function buildPuppyPdf(data) {
  const { puppy, litter, breeder, owner, collarName, speciesWord, weights, health, reminders, photos } = data;
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.setProperties({
    title: clean(`Carnet de suivi - ${puppy.name}`),
    subject: clean(`${litter.breed} - ${litter.name}`),
    author: clean(breeder.name),
    creator: "LitterLog",
  });

  let y = 0;
  const color = (rgb, kind = "text") => {
    if (kind === "text") doc.setTextColor(...rgb);
    else if (kind === "fill") doc.setFillColor(...rgb);
    else doc.setDrawColor(...rgb);
  };
  const font = (size, style = "normal") => { doc.setFont("helvetica", style); doc.setFontSize(size); };
  const write = (text, x, yy, options) => doc.text(clean(text), x, yy, options);

  // ---------- Pages et en-têtes ----------
  function runningHeader() {
    color(GREEN, "fill");
    doc.rect(0, 0, PAGE_W, 13, "F");
    font(9, "bold"); color([255, 255, 255]);
    write(`Carnet de suivi - ${puppy.name}`, MARGIN, 8.2);
    font(8, "normal");
    write(`${litter.breed} - ${litter.name}`, PAGE_W - MARGIN, 8.2, { align: "right" });
    y = 22;
  }

  function newPage() {
    doc.addPage();
    runningHeader();
  }

  const ensure = (height) => { if (y + height > PAGE_H - FOOTER_H) newPage(); };

  function section(title) {
    ensure(16);
    font(12, "bold"); color(GREEN);
    write(title, MARGIN, y);
    color(GREEN, "draw"); doc.setLineWidth(0.5);
    doc.line(MARGIN, y + 2, MARGIN + 28, y + 2);
    color(LINE, "draw"); doc.setLineWidth(0.2);
    doc.line(MARGIN + 28, y + 2, PAGE_W - MARGIN, y + 2);
    y += 9;
  }

  // ---------- Tableau avec retours à la ligne et en-tête répété sur chaque page ----------
  function table(columns, rows, emptyMessage) {
    if (!rows.length) {
      font(9, "normal"); color(MUTED);
      write(emptyMessage, MARGIN, y);
      y += 8;
      return;
    }
    const drawHeader = () => {
      color(GREEN_SOFT, "fill");
      doc.rect(MARGIN, y - 4.2, CONTENT_W, 6.4, "F");
      font(8, "bold"); color(GREEN);
      let x = MARGIN;
      for (const column of columns) {
        write(column.label, column.align === "right" ? x + column.width - 2 : x + 2, y, { align: column.align === "right" ? "right" : "left" });
        x += column.width;
      }
      y += 5.2;
    };
    ensure(14);
    drawHeader();
    rows.forEach((row, index) => {
      font(8.5, "normal");
      const wrapped = row.map((cell, i) => doc.splitTextToSize(clean(cell.text ?? cell), columns[i].width - 4));
      const lines = Math.max(...wrapped.map((cellLines) => cellLines.length));
      const height = lines * 4 + 2.4;
      if (y + height > PAGE_H - FOOTER_H) { newPage(); drawHeader(); }
      if (index % 2 === 1) {
        color([249, 250, 247], "fill");
        doc.rect(MARGIN, y - 3.6, CONTENT_W, height, "F");
      }
      let x = MARGIN;
      row.forEach((cell, i) => {
        font(8.5, cell.bold ? "bold" : "normal");
        color(cell.color ?? INK);
        const column = columns[i];
        const textX = column.align === "right" ? x + column.width - 2 : x + 2;
        doc.text(wrapped[i], textX, y, { align: column.align === "right" ? "right" : "left", lineHeightFactor: 1.15 });
        x += column.width;
      });
      y += height;
    });
    y += 4;
  }

  // ---------- Première page : bandeau d'identité ----------
  color(GREEN, "fill");
  doc.rect(0, 0, PAGE_W, 50, "F");
  font(8, "bold"); color([196, 216, 200]);
  write("CARNET DE SUIVI", MARGIN, 14, { charSpace: 0.6 });
  font(27, "bold"); color([255, 255, 255]);
  write(puppy.name, MARGIN, 28);
  font(10.5, "normal"); color([214, 228, 217]);
  write(`${litter.breed} - ${speciesWord} ${puppy.sex === "M" ? "mâle" : "femelle"} - collier ${collarName}`, MARGIN, 37);
  font(9, "normal");
  write(`Éleveur : ${breeder.name}${breeder.email ? ` - ${breeder.email}` : ""}`, MARGIN, 44);

  if (photos[0]) {
    const picture = await coverJpeg(photos[0], 1, 600);
    color([255, 255, 255], "fill");
    doc.roundedRect(PAGE_W - MARGIN - 34, 7, 34, 34, 3, 3, "F");
    doc.addImage(picture, "JPEG", PAGE_W - MARGIN - 33, 8, 32, 32);
  }
  y = 62;

  // ---------- Identité ----------
  const latestWeight = weights[weights.length - 1];
  const chipEvent = [...health].reverse().find((event) => event.event_type === "puce");
  const ownerLine = owner ? [owner.name, owner.email, owner.phone].filter(Boolean).join(" - ") : "";
  const facts = [
    ["Naissance", `${dateFr(litter.birth_date)} (${ageInDays(litter.birth_date, new Date().toISOString())} jours)`],
    ["Race", litter.breed],
    ["Sexe", puppy.sex === "M" ? "Mâle" : "Femelle"],
    ["Statut", puppy.status ? puppy.status.charAt(0).toUpperCase() + puppy.status.slice(1) : ""],
    ["Poids de naissance", `${puppy.birth_weight_g} g`],
    ["Dernier poids", latestWeight ? `${latestWeight.weight_g} g (${dateFr(latestWeight.recorded_at)})` : ""],
    ["Mère", litter.mother_name],
    ["Père", litter.father_name],
    ["Identification", chipEvent ? `${chipEvent.title} (${dateFr(chipEvent.event_date)})` : ""],
    ["Propriétaire", ownerLine],
  ].filter(([, value]) => value);

  section("Identité");
  const columnWidth = CONTENT_W / 2;
  for (let i = 0; i < facts.length; i += 2) {
    ensure(12);
    facts.slice(i, i + 2).forEach(([label, value], index) => {
      const x = MARGIN + index * columnWidth;
      font(7.5, "normal"); color(MUTED);
      write(label.toUpperCase(), x, y, { charSpace: 0.3 });
      font(10, "bold"); color(INK);
      const lines = doc.splitTextToSize(clean(value), columnWidth - 6);
      doc.text(lines.slice(0, 2), x, y + 4.8);
    });
    y += 12.5;
  }
  y += 3;

  // ---------- Courbe de poids ----------
  section("Courbe de croissance");
  const chartHeight = 62;
  ensure(chartHeight + 6);
  color(LINE, "draw"); doc.setLineWidth(0.2);
  doc.roundedRect(MARGIN, y, CONTENT_W, chartHeight, 2, 2);
  if (weights.length < 2) {
    font(9, "normal"); color(MUTED);
    write("La courbe apparaîtra dès la deuxième pesée.", MARGIN + CONTENT_W / 2, y + chartHeight / 2, { align: "center" });
  } else {
    const left = MARGIN + 16;
    const right = PAGE_W - MARGIN - 6;
    const top = y + 7;
    const bottom = y + chartHeight - 11;
    const values = weights.map((entry) => entry.weight_g);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const spread = Math.max(1, high - low);
    const yMin = low - spread * 0.1;
    const yMax = high + spread * 0.1;
    const t0 = dayStart(weights[0].recorded_at);
    const t1 = Math.max(t0 + 86_400_000, dayStart(weights[weights.length - 1].recorded_at));
    const px = (time) => left + ((time - t0) / (t1 - t0)) * (right - left);
    const py = (weight) => bottom - ((weight - yMin) / (yMax - yMin)) * (bottom - top);
    // Grille horizontale et repères de poids
    font(7, "normal");
    for (let step = 0; step <= 3; step += 1) {
      const weight = yMin + ((yMax - yMin) * step) / 3;
      const gy = py(weight);
      color(LINE, "draw"); doc.setLineWidth(0.15);
      doc.line(left, gy, right, gy);
      color(MUTED);
      write(`${Math.round(weight)} g`, left - 2, gy + 1, { align: "right" });
    }
    // Repères de dates (âge en jours depuis la naissance)
    for (let step = 0; step <= 4; step += 1) {
      const time = t0 + ((t1 - t0) * step) / 4;
      color(MUTED);
      write(`J+${ageInDays(litter.birth_date, new Date(time).toISOString())}`, px(time), bottom + 5, { align: "center" });
    }
    // Courbe et points
    color(GREEN, "draw"); doc.setLineWidth(0.7);
    for (let i = 1; i < weights.length; i += 1) {
      doc.line(px(dayStart(weights[i - 1].recorded_at)), py(weights[i - 1].weight_g), px(dayStart(weights[i].recorded_at)), py(weights[i].weight_g));
    }
    color(GREEN, "fill");
    for (const entry of weights) doc.circle(px(dayStart(entry.recorded_at)), py(entry.weight_g), 0.9, "F");
  }
  y += chartHeight + 8;

  // ---------- Pesées ----------
  section(`Historique des pesées (${weights.length})`);
  const weightRows = weights.map((entry, index) => {
    const previous = weights[index - 1];
    const change = previous ? entry.weight_g - previous.weight_g : null;
    const percent = previous && previous.weight_g ? (change / previous.weight_g) * 100 : null;
    const tone = change === null ? INK : change >= 0 ? GOOD : BAD;
    return [
      dateFr(entry.recorded_at),
      `J+${ageInDays(litter.birth_date, entry.recorded_at)}`,
      { text: `${entry.weight_g} g`, bold: true },
      { text: change === null ? "-" : `${change >= 0 ? "+" : ""}${change} g`, color: tone },
      { text: percent === null ? "-" : `${percent >= 0 ? "+" : ""}${decimal(percent)} %`, color: tone },
    ];
  });
  table(
    [
      { label: "Date", width: 36 }, { label: "Âge", width: 28 }, { label: "Poids", width: 36, align: "right" },
      { label: "Variation", width: 44, align: "right" }, { label: "Variation (%)", width: 38, align: "right" },
    ],
    weightRows,
    "Aucune pesée enregistrée.",
  );

  // ---------- Carnet de santé ----------
  section(`Carnet de santé (${health.length})`);
  table(
    [
      { label: "Date", width: 26 }, { label: "Type", width: 40 }, { label: "Produit / intitulé", width: 62 }, { label: "Notes", width: 54 },
    ],
    health.map((event) => [
      dateFr(event.event_date),
      data.healthLabels[event.event_type] ?? "Soin",
      { text: event.title, bold: true },
      event.notes || "",
    ]),
    "Aucun soin consigné pour le moment.",
  );

  // ---------- Prochaines échéances ----------
  if (reminders.length) {
    section("Prochaines échéances");
    table(
      [{ label: "Date", width: 30 }, { label: "Heure", width: 18 }, { label: "Type", width: 46 }, { label: "Détail", width: 88 }],
      reminders.map((reminder) => [
        dateFr(reminder.reminder_date),
        reminder.reminder_time || "-",
        data.reminderLabels[reminder.reminder_type] ?? "Rappel",
        { text: reminder.title, bold: true },
      ]),
      "",
    );
  }

  // ---------- Album photos (jusqu'à 6 photos) ----------
  const album = photos.slice(0, 6);
  if (album.length) {
    section("Album photo");
    const cell = (CONTENT_W - 8) / 3;
    const cellH = cell * 0.75;
    for (let i = 0; i < album.length; i += 3) {
      ensure(cellH + 4);
      for (let j = 0; j < 3 && i + j < album.length; j += 1) {
        const picture = await coverJpeg(album[i + j], 4 / 3, 700);
        doc.addImage(picture, "JPEG", MARGIN + j * (cell + 4), y, cell, cellH);
      }
      y += cellH + 4;
    }
  }

  // ---------- Mention finale ----------
  ensure(20);
  y += 2;
  font(8, "normal"); color(MUTED);
  const note = doc.splitTextToSize(clean("Ce récapitulatif est établi par l'éleveur à titre d'information. Il ne remplace ni le carnet de santé ou passeport officiels, ni les prescriptions du vétérinaire."), CONTENT_W);
  doc.text(note, MARGIN, y);

  // ---------- Pied de page sur chaque page ----------
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    color(LINE, "draw"); doc.setLineWidth(0.2);
    doc.line(MARGIN, PAGE_H - 12, PAGE_W - MARGIN, PAGE_H - 12);
    font(7.5, "normal"); color(MUTED);
    write(`Document généré le ${dateFr(new Date().toISOString())} avec LitterLog`, MARGIN, PAGE_H - 7.5);
    write(`Page ${page} / ${pages}`, PAGE_W - MARGIN, PAGE_H - 7.5, { align: "right" });
  }

  const slug = clean(puppy.name).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "animal";
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return { blob: doc.output("blob"), fileName: `litterlog-${slug}-${stamp}.pdf` };
}
