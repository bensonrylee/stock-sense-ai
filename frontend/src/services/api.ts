import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 10000,
});

api.interceptors.request.use(
  (config) => {
    console.log(`Making ${config.method?.toUpperCase()} request to ${config.url}`);
    return config;
  },
  (error) => {
    console.error('Request error:', error);
    return Promise.reject(error);
  }
);

api.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    if (error.response) {
      console.error('Response error:', error.response.data);
    } else if (error.request) {
      console.error('No response received:', error.request);
    } else {
      console.error('Error:', error.message);
    }
    return Promise.reject(error);
  }
);

export interface StockData {
  symbol: string;
  name: string;
  price: number;
  previousClose: number;
  change: number;
  changePercent: number;
  volume: number;
  marketCap: number;
  dayHigh: number;
  dayLow: number;
  weekHigh52: number;
  weekLow52: number;
  pe: number | null;
  eps: number | null;
  beta: number | null;
  timestamp: string;
}

export interface HistoricalData {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const stockAPI = {
  getStock: async (symbol: string): Promise<StockData> => {
    const response = await api.get(`/api/stock/${symbol}`);
    return response.data;
  },

  getHistoricalData: async (symbol: string, period: string = '1mo'): Promise<HistoricalData[]> => {
    const response = await api.get(`/api/stock/${symbol}/history`, {
      params: { period }
    });
    return response.data;
  },

  searchStocks: async (query: string) => {
    const response = await api.get('/api/search', {
      params: { q: query }
    });
    return response.data;
  },

  getTrending: async (): Promise<StockData[]> => {
    const response = await api.get('/api/trending');
    return response.data;
  }
};

export default api;