const fetchService = require("./fetchService");
const apiAuth = fetchService("https://authserver.ely.by");
const apiAccount = fetchService("https://account.ely.by");
const apiSkin = fetchService("http://skinsystem.ely.by");

/**
 * Fetch API Ely.by
 * @returns
 */
module.exports = {
  ElyByLogin: async function (login, password) {
    const data = {
      agent: { name: "Minecraft", version: 1 },
      username: login,
      password: password,
      requestUser: true,
    };
    const res = await apiAuth.post("/auth/authenticate", data);
    return res;
  },
  ElyByRefreshToken: async function (accessToken, clientToken) {
    const data = { accessToken, clientToken, requestUser: true };
    const res = await apiAuth.post("/auth/refresh", data);
    return res;
  },
  ElyByTokenValid: async function (accessToken, clientToken) {
    const data = { accessToken, clientToken };
    const res = await apiAuth.post("/auth/validate", data);
    return res;
  },
  ElyByAccount: async function (accessToken) {
    const res = await apiAccount.get("/api/account/v1/info", {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });
    return res;
  },
  ElyBySkinCape: async function (nickname) {
    const res = await apiSkin.get(`/profile/${nickname}`);
    return res;
  },
  ElyBySkinCapeUpload: async function (accessToken, form) {
    const res = await apiAuth.post("https://ely.by/skins/upload", form, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res;
  },
};
