import axios, { AxiosError, InternalAxiosRequestConfig } from "axios";

const authOptions = {
  withCredentials: true,
  xsrfCookieName: "csrftoken",
  xsrfHeaderName: "X-CSRFToken",
};

const api = axios.create({
  baseURL: "/api",
  headers: { "Content-Type": "application/json" },
  ...authOptions,
});

const refreshClient = axios.create({ baseURL: "/api", ...authOptions });
let accessToken: string | null = null;
let sessionVersion = 0;
let refreshPromise: Promise<string> | null = null;
let loggingOut = false;

type SessionRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _sessionVersion?: number;
};

localStorage.removeItem("access");
localStorage.removeItem("refresh");

export const getAccessToken = () => accessToken;

export const setAccessToken = (token: string) => {
  sessionVersion += 1;
  accessToken = token;
};

export const clearAuthTokens = () => {
  sessionVersion += 1;
  accessToken = null;
};

export const hasCsrfCookie = () =>
  document.cookie.split(";").some((cookie) => cookie.trim().startsWith("csrftoken="));

export const refreshAuthToken = () => {
  if (!refreshPromise) {
    const version = sessionVersion;
    refreshPromise = refreshClient.post<{ access: string }>("/auth/refresh/", {})
      .then(({ data }) => {
        if (version !== sessionVersion) throw new Error("Session changed during refresh.");
        accessToken = data.access;
        return data.access;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
};

export const logoutWithCookie = async () => {
  loggingOut = true;
  try {
    if (refreshPromise) await refreshPromise;
    await api.post("/auth/logout/", {});
    clearAuthTokens();
  } finally {
    loggingOut = false;
  }
};

api.interceptors.request.use((config: SessionRequestConfig) => {
  if (config.data instanceof FormData) {
    delete config.headers["Content-Type"];
  }
  if (accessToken && config.url !== "/auth/login/") {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  config._sessionVersion = sessionVersion;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (err: AxiosError) => {
    if (!err.config) return Promise.reject(err);
    const original = err.config as SessionRequestConfig;
    if (err.response?.status !== 401 || original._retry || original.url === "/auth/login/") {
      return Promise.reject(err);
    }
    if (original._sessionVersion !== sessionVersion ||
        (loggingOut && original.url !== "/auth/logout/")) {
      return Promise.reject(err);
    }

    original._retry = true;
    const currentToken = getAccessToken();
    if (currentToken && original.headers.Authorization !== `Bearer ${currentToken}`) {
      original.headers.Authorization = `Bearer ${currentToken}`;
      return api(original);
    }

    try {
      const token = await refreshAuthToken();
      original.headers.Authorization = `Bearer ${token}`;
      return api(original);
    } catch (refreshError) {
      if (original._sessionVersion === sessionVersion && axios.isAxiosError(refreshError) &&
          (refreshError.response?.status === 400 || refreshError.response?.status === 401)) {
        clearAuthTokens();
        window.location.href = "/login";
      }
      return Promise.reject(refreshError);
    }
  },
);

export default api;
