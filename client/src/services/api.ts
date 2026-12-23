import axios from 'axios';

const DEFAULT_API_URL = 'http://localhost:5000/api';

export const API_BASE_URL = (import.meta.env.VITE_API_URL?.trim() || DEFAULT_API_URL).replace(
  /\/+$/,
  '',
);

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 5000,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
});
