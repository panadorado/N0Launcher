const { stringify } = require("qs");

function fetchService(baseURL) {
  // ===== Validate baseURL =====
  if (!baseURL || typeof baseURL !== "string" || baseURL.trim() === "") {
    throw new Error(`[fetchCustom] baseURL empty`);
  }

  const trimmedURL = baseURL.trim();
  if (!/^https?:\/\//i.test(trimmedURL)) {
    throw new Error(`[fetchCustom] baseURL http://... or https://..."`);
  }

  const defaultHeaders = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };

  /**
   * @param {string} url - đường dẫn tương đối hoặc tuyệt đối
   * @param {RequestInit & { params?: object }} options
   */
  async function request(url, options = {}) {
    const { params, headers = {}, body, ...rest } = options;

    // Xử lý query params bằng qs
    let finalUrl = url.startsWith("http") ? url : `${baseURL}${url}`;
    if (params && Object.keys(params).length > 0) {
      const query = stringify(params);
      finalUrl += (finalUrl.includes("?") ? "&" : "?") + query;
    }

    const config = {
      ...rest,
      headers: {
        ...defaultHeaders,
        ...headers,
      },
    };

    // Tự động stringify body nếu là object — RIÊNG FormData (multipart, dùng
    // khi upload file như skin) thì KHÔNG stringify và PHẢI xoá header
    // "Content-Type" mặc định (application/json) để fetch tự sinh đúng
    // "multipart/form-data; boundary=..."; nếu giữ nguyên Content-Type cũ,
    // server nhận (Mojang) sẽ không đọc được phần file đính kèm.
    if (body instanceof FormData) {
      delete config.headers["Content-Type"];
      config.body = body;
    } else if (body && typeof body === "object") {
      config.body = JSON.stringify(body);
    } else if (body) {
      config.body = body;
    }

    try {
      const response = await fetch(finalUrl, config);

      // Giống interceptor response của axios: trả về response hoặc reject
      if (!response.ok) {
        const error = new Error(
          `HTTP ${response.status}: ${response.statusText}`,
        );
        error.response = response;
        error.status = response.status;
        throw error;
      }

      return response;
    } catch (error) {
      // Giống interceptor request/response error
      return Promise.reject(error);
    }
  }

  // Các method tiện dụng giống axios
  return {
    get: (url, options = {}) => request(url, { ...options, method: "GET" }),
    post: (url, body, options = {}) =>
      request(url, { ...options, method: "POST", body }),
    put: (url, body, options = {}) =>
      request(url, { ...options, method: "PUT", body }),
    patch: (url, body, options = {}) =>
      request(url, { ...options, method: "PATCH", body }),
    delete: (url, options = {}) =>
      request(url, { ...options, method: "DELETE" }),
    request, // nếu cần gọi trực tiếp
  };
}

module.exports = fetchService;
