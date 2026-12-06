const fs = require("node:fs");
const path = require("node:path");
const { writeLucideSubset } = require("./lucide-subset.cjs");

const root = path.resolve(__dirname, "..", "..");
const vendorDir = path.join(root, "static", "vendor");
const fontDir = path.join(vendorDir, "fonts");
const packageJson = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf8"),
);
const versions = packageJson.devDependencies;

fs.mkdirSync(fontDir, { recursive: true });

function copyPackageFile(packageName, sourceRelativePath, destinationName) {
  const source = path.join(root, "node_modules", packageName, sourceRelativePath);
  const destination = path.join(destinationName.startsWith("fonts/") ? fontDir : vendorDir,
    destinationName.replace(/^fonts\//, ""));
  fs.copyFileSync(source, destination);
}

writeLucideSubset(root, versions.lucide);
fs.rmSync(path.join(vendorDir, `lucide-${versions.lucide}.min.js`), { force: true });
copyPackageFile("lucide", "LICENSE", "LICENSE-lucide.txt");
copyPackageFile("tailwindcss", "LICENSE", "LICENSE-tailwindcss.txt");

// Paper shaders (metal liquido da marca): ESM puro sem dependencias, servido como esta.
const shadersSrc = path.join(root, "node_modules", "@paper-design", "shaders");
const shadersDest = path.join(vendorDir, `paper-shaders-${versions["@paper-design/shaders"]}`);
fs.rmSync(shadersDest, { recursive: true, force: true });
fs.mkdirSync(shadersDest, { recursive: true });
fs.cpSync(path.join(shadersSrc, "dist"), shadersDest, {
  recursive: true,
  filter: (src) => fs.statSync(src).isDirectory() || src.endsWith(".js"),
});
fs.copyFileSync(path.join(shadersSrc, "LICENSE"), path.join(vendorDir, "LICENSE-paper-shaders.txt"));
copyPackageFile(
  "@fontsource-variable/inter",
  "files/inter-latin-ext-wght-normal.woff2",
  "fonts/inter-latin-ext-wght-normal.woff2",
);
copyPackageFile(
  "@fontsource-variable/inter",
  "files/inter-latin-wght-normal.woff2",
  "fonts/inter-latin-wght-normal.woff2",
);
copyPackageFile(
  "@fontsource-variable/inter",
  "LICENSE",
  "LICENSE-fontsource-inter.txt",
);
copyPackageFile(
  "@fontsource-variable/jetbrains-mono",
  "files/jetbrains-mono-latin-ext-wght-normal.woff2",
  "fonts/jetbrains-mono-latin-ext-wght-normal.woff2",
);
copyPackageFile(
  "@fontsource-variable/jetbrains-mono",
  "files/jetbrains-mono-latin-wght-normal.woff2",
  "fonts/jetbrains-mono-latin-wght-normal.woff2",
);
copyPackageFile(
  "@fontsource-variable/jetbrains-mono",
  "LICENSE",
  "LICENSE-fontsource-jetbrains-mono.txt",
);

const fontCss = `
@font-face {
  font-family: "Inter Variable";
  font-style: normal;
  font-display: swap;
  font-weight: 100 900;
  src: url("/static/vendor/fonts/inter-latin-ext-wght-normal.woff2") format("woff2-variations");
  unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
}
@font-face {
  font-family: "Inter Variable";
  font-style: normal;
  font-display: swap;
  font-weight: 100 900;
  src: url("/static/vendor/fonts/inter-latin-wght-normal.woff2") format("woff2-variations");
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}
@font-face {
  font-family: "JetBrains Mono Variable";
  font-style: normal;
  font-display: swap;
  font-weight: 100 800;
  src: url("/static/vendor/fonts/jetbrains-mono-latin-ext-wght-normal.woff2") format("woff2-variations");
  unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
}
@font-face {
  font-family: "JetBrains Mono Variable";
  font-style: normal;
  font-display: swap;
  font-weight: 100 800;
  src: url("/static/vendor/fonts/jetbrains-mono-latin-wght-normal.woff2") format("woff2-variations");
  unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
}
`.trimStart();

// Fontes cursivas da assinatura do tecnico (Configuracao local): so os subsets latin e latin-ext, pesos estaticos.
const signatureFonts = [
  ["herr-von-muellerhoff", "Herr Von Muellerhoff"],
  ["mrs-saint-delafield", "Mrs Saint Delafield"],
  ["great-vibes", "Great Vibes"],
  ["alex-brush", "Alex Brush"],
  ["homemade-apple", "Homemade Apple"],
];
let signatureCss = "";
for (const [id, family] of signatureFonts) {
  const packageName = `@fontsource/${id}`;
  const packageCss = fs.readFileSync(path.join(root, "node_modules", packageName, "400.css"), "utf8");
  for (const subset of ["latin-ext", "latin"]) {
    const file = `${id}-${subset}-400-normal.woff2`;
    if (!fs.existsSync(path.join(root, "node_modules", packageName, "files", file))) continue;
    const block = packageCss.match(new RegExp(`/\\* ${id}-${subset}-400-normal \\*/\\s*@font-face \\{[^}]*\\}`));
    const range = block && block[0].match(/unicode-range:\s*([^;]+);/);
    if (!range) throw new Error(`unicode-range ausente: ${id} ${subset}`);
    copyPackageFile(packageName, `files/${file}`, `fonts/${file}`);
    signatureCss += `@font-face {
  font-family: "${family}";
  font-style: normal;
  font-display: swap;
  font-weight: 400;
  src: url("/static/vendor/fonts/${file}") format("woff2");
  unicode-range: ${range[1]};
}
`;
  }
  copyPackageFile(packageName, "LICENSE", `LICENSE-fontsource-${id}.txt`);
}

fs.writeFileSync(path.join(vendorDir, "fonts.css"), fontCss + signatureCss, "utf8");
