function buildCSP(configs) {
  // Các keyword CSP cần bọc trong dấu nháy đơn
  const keywords = new Set([
    "self",
    "unsafe-inline",
    "unsafe-eval",
    "unsafe-hashes",
    "none",
    "strict-dynamic",
  ]);

  const directives = Object.entries(configs).map(([directive, values]) => {
    const valueStr = values
      .map((v) => (keywords.has(v) ? `'${v}'` : v))
      .join(" ");
    return `${directive} ${valueStr}`;
  });

  return [directives.join("; ")];
}

// Test
const configs = {
  "default-src": ["self"],
  "script-src": ["self", "unsafe-inline"],
  "style-src": ["self", "unsafe-inline"],
  "img-src": [
    "self",
    "data: blob: http://textures.minecraft.net",
    "data: blob: http://ely.by",
    "data: blob: https://ely.by",
    "data: blob: https://account.ely.by",
    "data: blob: https://mineskin.eu",
    "data: blod: https://modrinth.com",
  ],
  "connect-src": ["self"],
};

module.exports = (details, callback) => {
  if (!details.url.startsWith("file://")) {
    return callback({ responseHeaders: details.responseHeaders });
  }

  return callback({
    responseHeaders: {
      ...details.responseHeaders,
      "Content-Security-Policy": buildCSP(configs),
    },
  });
};
