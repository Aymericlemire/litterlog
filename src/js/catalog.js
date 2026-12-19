/*
 * catalog.js — les listes de choix de LitterLog : races, types de soins, produits, types de rappels.
 *
 * Ces listes servent à PROPOSER des suggestions (saisie rapide). Dans tous les champs concernés,
 * l'éleveur peut aussi taper librement un autre nom : rien n'est limitatif.
 *
 * Les noms de produits sont donnés à titre indicatif (les gammes et appellations varient selon les
 * pays et les laboratoires). Ce n'est pas un conseil vétérinaire : suivez toujours les prescriptions
 * et le calendrier de votre vétérinaire.
 */

// ---------- Races ----------
const DOG_BREEDS = [
  "Affenpinscher", "Airedale Terrier", "Akita américain", "Akita Inu", "Alaskan Malamute", "American Staffordshire Terrier",
  "Ariégeois", "Azawakh", "Barbet", "Barzoï", "Basenji", "Basset artésien normand", "Basset bleu de Gascogne",
  "Basset fauve de Bretagne", "Basset Hound", "Beagle", "Beagle-Harrier", "Bearded Collie", "Beauceron",
  "Bedlington Terrier", "Berger allemand", "Berger américain miniature", "Berger australien", "Berger belge Groenendael",
  "Berger belge Laekenois", "Berger belge Malinois", "Berger belge Tervueren", "Berger blanc suisse", "Berger catalan",
  "Berger de Bergame", "Berger de Brie (Briard)", "Berger de Maremme et des Abruzzes", "Berger de Picardie",
  "Berger des Pyrénées", "Berger des Shetland", "Berger hollandais", "Berger polonais de plaine", "Berger d'Anatolie (Kangal)",
  "Berger d'Asie centrale", "Berger du Caucase", "Berger islandais", "Berger yougoslave", "Bichon à poil frisé",
  "Bichon bolonais", "Bichon havanais", "Bichon maltais", "Billy", "Black and Tan Coonhound", "Bloodhound (Chien de Saint-Hubert)",
  "Bobtail", "Boerboel", "Bolonka zwetna", "Border Collie", "Border Terrier", "Boston Terrier", "Bouledogue anglais",
  "Bouledogue américain", "Bouledogue français", "Bouvier australien", "Bouvier bernois", "Bouvier de l'Entlebuch",
  "Bouvier des Ardennes", "Bouvier des Flandres", "Boxer", "Boykin Spaniel", "Bracco italiano", "Braque allemand à poil court (Kurzhaar)",
  "Braque allemand à poil dur (Drahthaar)", "Braque d'Auvergne", "Braque de l'Ariège", "Braque de Weimar", "Braque du Bourbonnais",
  "Braque français type Gascogne", "Braque français type Pyrénées", "Braque hongrois (Vizsla)", "Braque Saint-Germain",
  "Braque slovaque", "Broholmer", "Bruno du Jura", "Bull Terrier", "Bull Terrier miniature", "Bulldog continental",
  "Bullmastiff", "Ca de Bou (Dogue de Majorque)", "Cairn Terrier", "Caniche grand", "Caniche moyen", "Caniche nain", "Caniche toy",
  "Cane Corso", "Cavalier King Charles", "Cavapoo", "Chesapeake Bay Retriever", "Chien courant de Bavière",
  "Chien courant de Hanovre", "Chien courant d'Istrie", "Chien courant slovaque", "Chien courant suisse", "Chien d'Artois",
  "Chien d'eau américain", "Chien d'eau espagnol", "Chien d'eau irlandais", "Chien d'eau portugais", "Chien d'élan norvégien",
  "Chien d'ours de Carélie", "Chien de Canaan", "Chien de Groenland", "Chien d'Eskimo canadien", "Chien de montagne de l'Atlas (Aïdi)",
  "Chien de montagne des Pyrénées", "Chien du Pharaon", "Chien nu du Pérou", "Chien nu mexicain (Xoloitzcuintle)",
  "Chien thaïlandais Ridgeback", "Chien chinois à crête", "Chihuahua à poil court", "Chihuahua à poil long", "Chow-Chow",
  "Cirneco de l'Etna", "Cimarrón uruguayo", "Clumber Spaniel", "Cocker américain", "Cocker anglais", "Colley à poil court",
  "Colley à poil long", "Coton de Tuléar", "Curly-Coated Retriever", "Dalmatien", "Dandie Dinmont Terrier", "Deerhound",
  "Dobermann", "Dogue allemand", "Dogue argentin", "Dogue de Bordeaux", "Dogue du Tibet", "Drever", "Elkhound norvégien",
  "Entlebucher", "Épagneul allemand (Wachtelhund)", "Épagneul bleu de Picardie", "Épagneul breton", "Épagneul de Pont-Audemer",
  "Épagneul français", "Épagneul japonais", "Épagneul nain continental (Papillon)", "Épagneul nain continental (Phalène)",
  "Épagneul picard", "Épagneul tibétain", "Eurasier", "Field Spaniel", "Fila Brasileiro", "Flat-Coated Retriever",
  "Fox Terrier à poil dur", "Fox Terrier à poil lisse", "Foxhound américain", "Foxhound anglais", "Galgo espagnol",
  "Gascon saintongeois", "Glen of Imaal Terrier", "Golden Retriever", "Goldendoodle", "Grand Basset Griffon vendéen",
  "Grand bleu de Gascogne", "Grand bouvier suisse", "Greyhound", "Griffon belge", "Griffon bleu de Gascogne",
  "Griffon bruxellois", "Griffon fauve de Bretagne", "Griffon d'arrêt à poil dur (Korthals)", "Griffon nivernais",
  "Harrier", "Hovawart", "Husky sibérien", "Jack Russell Terrier", "Jagdterrier (Terrier allemand de chasse)", "Jindo coréen",
  "Kai", "Keeshond", "Kelpie australien", "Kerry Blue Terrier", "Kishu", "Komondor", "Kromfohrländer", "Kuvasz",
  "Labradoodle", "Labrador Retriever", "Lagotto Romagnolo", "Laïka de Sibérie occidentale", "Laïka russo-européen",
  "Lakeland Terrier", "Landseer", "Leonberg", "Lévrier afghan", "Lévrier hongrois (Magyar Agar)", "Lévrier irlandais (Irish Wolfhound)",
  "Lévrier italien (Piccolo)", "Lévrier polonais (Chart Polski)", "Lévrier russe", "Lhassa Apso", "Loulou de Poméranie",
  "Lundehund norvégien", "Lurcher", "Malinois", "Manchester Terrier", "Mastiff", "Mâtin de Naples", "Mâtin des Pyrénées",
  "Mâtin espagnol", "Mudi", "Münsterländer grand", "Münsterländer petit", "Norfolk Terrier", "Norwich Terrier",
  "Nova Scotia Duck Tolling Retriever", "Owczarek Podhalanski (Berger des Tatras)", "Parson Russell Terrier", "Pékinois",
  "Perro de Presa Canario", "Petit Basset Griffon vendéen", "Petit bleu de Gascogne", "Petit brabançon", "Pharaoh Hound",
  "Pinscher allemand", "Pinscher nain", "Plott Hound", "Podenco canario", "Podenco ibicenco", "Podenco andalou", "Pointer anglais",
  "Poitevin", "Porcelaine", "Puli", "Pumi", "Rafeiro do Alentejo", "Rat Terrier", "Retriever de la baie de Chesapeake",
  "Rhodesian Ridgeback", "Rottweiler", "Saint-Bernard", "Saluki", "Samoyède", "Schapendoes", "Schipperke", "Schnauzer géant",
  "Schnauzer moyen", "Schnauzer nain", "Scottish Terrier", "Sealyham Terrier", "Setter anglais", "Setter Gordon",
  "Setter irlandais", "Setter irlandais rouge et blanc", "Shar Pei", "Shiba Inu", "Shih Tzu", "Shikoku", "Silken Windhound",
  "Silky Terrier australien", "Skye Terrier", "Sloughi", "Soft Coated Wheaten Terrier", "Spinone italien",
  "Spitz allemand grand", "Spitz allemand moyen", "Spitz allemand nain (Poméranien)", "Spitz allemand petit",
  "Spitz allemand Wolfspitz (Keeshond)", "Spitz finlandais", "Spitz japonais", "Spitz des Wisigoths (Vallhund suédois)",
  "Springer anglais", "Springer gallois", "Staffordshire Bull Terrier", "Sussex Spaniel", "Teckel nain", "Teckel à poil dur",
  "Teckel à poil long", "Teckel à poil ras", "Teckel lapin (Kaninchen)", "Terre-Neuve", "Terrier australien", "Terrier brésilien",
  "Terrier du Tibet", "Terrier noir russe", "Terrier tchèque (Cesky Terrier)", "Tosa", "Weimaraner", "Welsh Corgi Cardigan",
  "Welsh Corgi Pembroke", "Welsh Terrier", "West Highland White Terrier", "Whippet", "Yorkshire Terrier",
  "Croisé / sans race", "Autre race",
];

const CAT_BREEDS = [
  "Abyssin", "American Curl", "American Shorthair", "American Wirehair", "Balinais", "Bengal", "Bleu russe", "Bombay",
  "British Longhair", "British Shorthair", "Burmese", "Burmilla", "Chartreux", "Chausie", "Cornish Rex", "Cymric",
  "Devon Rex", "Donskoy", "Européen (poil court)", "Exotic Shorthair", "Havana Brown", "Highlander", "Himalayen",
  "Japanese Bobtail", "Javanais", "Khao Manee", "Korat", "Kurilian Bobtail", "LaPerm", "Lykoi", "Maine Coon", "Manx",
  "Mau égyptien", "Mekong Bobtail", "Munchkin", "Nebelung", "Néva Masquerade", "Norvégien", "Ocicat", "Ojos Azules",
  "Oriental", "Persan", "Peterbald", "Pixie-bob", "Ragamuffin", "Ragdoll", "Sacré de Birmanie", "Savannah",
  "Scottish Fold", "Scottish Straight", "Selkirk Rex", "Siamois", "Sibérien", "Singapura", "Snowshoe", "Somali",
  "Sokoke", "Sphynx", "Thaï", "Tiffany (Chantilly)", "Tonkinois", "Toyger", "Turc d'Angora", "Turc de Van",
  "Ukrainian Levkoy", "York Chocolat", "Croisé / chat de gouttière", "Autre race",
];

const collator = new Intl.Collator("fr", { sensitivity: "base" });
const sortedUnique = (list) => [...new Set(list)].sort((a, b) => {
  // "Croisé" et "Autre" restent en fin de liste
  const tail = (name) => (name.startsWith("Croisé") ? 1 : name.startsWith("Autre") ? 2 : 0);
  return tail(a) - tail(b) || collator.compare(a, b);
});

export const BREEDS = { chien: sortedUnique(DOG_BREEDS), chat: sortedUnique(CAT_BREEDS) };

// ---------- Types de soins et de santé ----------
// key : valeur enregistrée ; label : texte affiché ; group : regroupement dans la liste déroulante ;
// products : suggestions de produits/intitulés (par espèce, "all" = les deux)
const VACCINS = {
  chien: [
    "CHPPi (Carré, Hépatite, Parvovirose, Parainfluenza)", "CHPPi + Leptospirose (L4)", "Leptospirose (L4)",
    "Toux de chenil (Bordetella)", "Rage", "Maladie de Lyme (borréliose)", "Leishmaniose", "Primovaccination (1re injection)",
    "Primovaccination (2e injection)", "Primovaccination (3e injection)", "Rappel annuel", "Vaccin parvovirose seule",
  ],
  chat: [
    "Typhus (panleucopénie)", "Coryza (herpèsvirus + calicivirus)", "TCL (typhus + coryza)", "TCL + Leucose (FeLV)",
    "Leucose féline (FeLV)", "Chlamydiose", "Rage", "Primovaccination (1re injection)", "Primovaccination (2e injection)",
    "Primovaccination (3e injection)", "Rappel annuel",
  ],
};

const VERMIFUGES = [
  "Milbemax", "Drontal", "Drontal Puppy", "Panacur", "Cestem", "Prazitel", "Endogard", "Dolpac", "Telmin",
  "Fenbendazole", "Pyrantel", "Praziquantel", "Vermifuge liquide (suspension)", "Vermifuge en pâte",
];

const ANTIPARASITAIRES = [
  "Frontline", "Frontline Combo", "Advantix", "Advocate", "Stronghold", "Revolution", "Broadline", "Bravecto",
  "Bravecto Plus", "NexGard", "NexGard Spectra", "Simparica", "Simparica Trio", "Credelio", "Effitix", "Effipro",
  "Seresto (collier)", "Scalibor (collier)", "Vectra 3D", "Spot-on anti-puces", "Shampooing antiparasitaire",
];

const MEDICAMENTS = [
  "Antibiotique", "Amoxicilline", "Amoxicilline + acide clavulanique", "Métronidazole", "Anti-inflammatoire",
  "Antidouleur", "Antidiarrhéique", "Pansement digestif (diosmectite)", "Probiotique", "Réhydratation (soluté)",
  "Anticoccidien (Baycox)", "Antifongique (teigne)", "Collyre (yeux)", "Pommade ophtalmique", "Nettoyant auriculaire",
  "Gouttes auriculaires", "Antiseptique / désinfectant", "Désinfection du cordon ombilical", "Vitamines", "Complément en fer",
  "Complément en calcium", "Pâte énergétique", "Lait maternisé (complément)", "Antiémétique", "Cortisone",
];

const CONSULTATIONS = [
  "Visite de contrôle de la portée", "Visite d'adoption / certificat de bonne santé", "Consultation d'urgence",
  "Contrôle de croissance", "Examen clinique", "Contrôle cardiaque (auscultation)", "Contrôle des testicules (cryptorchidie)",
  "Détartrage", "Pose de la puce", "Suivi après traitement", "Téléconsultation", "Visite à domicile",
];

const DEPISTAGES = [
  "Dépistage dysplasie de la hanche", "Dépistage dysplasie du coude", "Échographie cardiaque", "Examen ophtalmologique (ECVO)",
  "Test auditif (BAER)", "Test génétique", "Test FIV / FeLV (chat)", "Test PKD (reins polykystiques)", "Test HCM (cardiomyopathie)",
  "Radiographie", "Échographie", "Analyse de selles (parasites)", "Prise de sang", "Test de la maladie de Willebrand",
  "Test d'atrophie rétinienne (PRA)", "Test de la mutation MDR1",
];

const CHIRURGIES = [
  "Castration", "Stérilisation", "Ablation des ergots", "Coupe de queue (selon réglementation)", "Hernie ombilicale",
  "Chirurgie de convenance", "Chirurgie d'urgence", "Suture", "Extraction dentaire", "Anesthésie",
];

export const HEALTH_TYPES = [
  { key: "vaccin", label: "Vaccin", group: "Prévention", products: VACCINS },
  { key: "vermifuge", label: "Vermifuge", group: "Prévention", products: { all: VERMIFUGES } },
  { key: "antiparasitaire", label: "Anti-puces / tiques", group: "Prévention", products: { all: ANTIPARASITAIRES } },
  { key: "puce", label: "Identification (puce / tatouage)", group: "Prévention", products: { all: ["Puce électronique", "Tatouage", "Enregistrement I-CAD / LOF / LOOF", "Carte d'identification"] } },
  { key: "medicament", label: "Médicament / traitement", group: "Soins", products: { all: MEDICAMENTS } },
  { key: "soin", label: "Autre soin", group: "Soins", products: { all: ["Pansement", "Bain médicamenteux", "Nourrissage au biberon", "Nourrissage à la sonde", "Massage / stimulation", "Mise en couveuse / chaleur", "Coupe des griffes", "Toilettage"] } },
  { key: "consultation", label: "Rendez-vous vétérinaire", group: "Vétérinaire", products: { all: CONSULTATIONS } },
  { key: "depistage", label: "Dépistage / examen / test", group: "Vétérinaire", products: { all: DEPISTAGES } },
  { key: "chirurgie", label: "Chirurgie / intervention", group: "Vétérinaire", products: { all: CHIRURGIES } },
  { key: "yeux_ouverts", label: "Ouverture des yeux", group: "Développement", products: { all: ["Yeux ouverts", "Yeux entièrement ouverts"] } },
  { key: "oreilles_ouvertes", label: "Ouverture des oreilles", group: "Développement", products: { all: ["Conduits auditifs ouverts"] } },
  { key: "premiers_pas", label: "Premiers pas / développement", group: "Développement", products: { all: ["Premiers pas", "Premières dents", "Premier jeu", "Test de comportement", "Socialisation"] } },
  { key: "sevrage", label: "Sevrage / alimentation", group: "Développement", products: { all: ["Début du sevrage", "Première alimentation solide", "Sevrage terminé", "Changement de croquettes"] } },
  { key: "administratif", label: "Papiers / remise", group: "Administratif", products: { all: ["Certificat vétérinaire de cession", "Passeport européen", "Déclaration de naissance (LOF / LOOF)", "Contrat de vente", "Remise à l'adoptant"] } },
];

// Libellés par clé (utilisés pour l'affichage des historiques et de la fiche propriétaire)
export const HEALTH_LABELS = Object.fromEntries(HEALTH_TYPES.map((type) => [type.key, type.label]));

// Suggestions de produits pour un type de soin et une espèce
export function healthProducts(typeKey, species) {
  const type = HEALTH_TYPES.find((item) => item.key === typeKey);
  if (!type) return [];
  return [...(type.products[species] ?? []), ...(type.products.all ?? [])];
}

// ---------- Types de rappels et rendez-vous ----------
export const REMINDER_TYPES = [
  { key: "vet", label: "Rendez-vous vétérinaire" },
  { key: "vaccin", label: "Vaccin à faire" },
  { key: "vermifuge", label: "Vermifuge à donner" },
  { key: "antiparasitaire", label: "Anti-puces / tiques" },
  { key: "medicament", label: "Traitement à donner" },
  { key: "pesee", label: "Pesée" },
  { key: "identification", label: "Identification (puce)" },
  { key: "depistage", label: "Dépistage / examen" },
  { key: "visite", label: "Visite d'un futur propriétaire" },
  { key: "remise", label: "Remise à l'adoptant" },
  { key: "mise_bas", label: "Mise bas prévue" },
  { key: "admin", label: "Démarche administrative" },
  { key: "autre", label: "Autre" },
];
export const REMINDER_LABELS = Object.fromEntries(REMINDER_TYPES.map((type) => [type.key, type.label]));

// Type de rappel correspondant à un type de soin (pour créer automatiquement le « prochain rappel »)
export const REMINDER_FOR_HEALTH = {
  vaccin: "vaccin", vermifuge: "vermifuge", antiparasitaire: "antiparasitaire", medicament: "medicament",
  consultation: "vet", depistage: "depistage", puce: "identification",
};
