const fetchService = require("./fetchService");

const api = fetchService("https://api.minecraftservices.com");
/**
 * Fetch API MoJang
 */
module.exports = {
  MoJangSkinCape: async function (accessToken) {
    const res = await api.get("/minecraft/profile", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res;
  },
  MoJangSkinCapeUpload: async function (accessToken, form) {
    const res = await api.post("/minecraft/profile/skins", form, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res;
  },
};
