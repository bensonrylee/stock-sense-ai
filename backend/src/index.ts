import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import routes from './api/routes';
import YahooScraper from './scrapers/yahoo';
import UnusualOptionsTracker from './analysis/options-analyzer';

dotenv.config();

const app = express();
const server = createServer(app);

// Initialize Socket.IO with CORS
const io = new SocketIOServer(server, {
  cors: {
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    methods: ['GET', 'POST'],
    credentials: true
  }
});

const PORT = process.env.PORT || 3001;

// Initialize services
const scraper = new YahooScraper();
const optionsTracker = new UnusualOptionsTracker();

// Track client subscriptions
const clientSubscriptions = new Map<string, Set<string>>(); // socketId -> Set of symbols
const symbolRooms = new Map<string, Set<string>>(); // symbol -> Set of socketIds

app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:5173',
  credentials: true
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api', routes);

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log(`New client connected: ${socket.id}`);
  clientSubscriptions.set(socket.id, new Set());

  // Handle subscription to specific stock updates
  socket.on('subscribe', (data: { symbol: string }) => {
    const { symbol } = data;
    const upperSymbol = symbol.toUpperCase();
    
    // Join symbol-specific room
    socket.join(`stock-${upperSymbol}`);
    
    // Track subscription
    const subs = clientSubscriptions.get(socket.id) || new Set();
    subs.add(upperSymbol);
    clientSubscriptions.set(socket.id, subs);
    
    // Add to symbol room tracking
    if (!symbolRooms.has(upperSymbol)) {
      symbolRooms.set(upperSymbol, new Set());
    }
    symbolRooms.get(upperSymbol)!.add(socket.id);
    
    socket.emit('subscribed', { 
      symbol: upperSymbol, 
      message: `Subscribed to ${upperSymbol} updates` 
    });
    
    console.log(`Client ${socket.id} subscribed to ${upperSymbol}`);
  });

  // Handle subscription to options flow
  socket.on('subscribe-options', (data: { symbol: string; type: 'flow' | 'unusual' }) => {
    const { symbol, type } = data;
    const upperSymbol = symbol.toUpperCase();
    
    // Join options-specific room
    socket.join(`options-${type}-${upperSymbol}`);
    
    socket.emit('subscribed-options', { 
      symbol: upperSymbol,
      type,
      message: `Subscribed to ${upperSymbol} options ${type}` 
    });
    
    console.log(`Client ${socket.id} subscribed to ${upperSymbol} options ${type}`);
    
    // Start sending mock flow data for demonstration
    if (type === 'flow') {
      startOptionsFlowSimulation(upperSymbol, socket.id);
    }
  });

  // Handle unsubscription
  socket.on('unsubscribe', (data: { symbol: string }) => {
    const { symbol } = data;
    const upperSymbol = symbol.toUpperCase();
    
    socket.leave(`stock-${upperSymbol}`);
    
    const subs = clientSubscriptions.get(socket.id);
    if (subs) {
      subs.delete(upperSymbol);
    }
    
    const room = symbolRooms.get(upperSymbol);
    if (room) {
      room.delete(socket.id);
      if (room.size === 0) {
        symbolRooms.delete(upperSymbol);
      }
    }
    
    console.log(`Client ${socket.id} unsubscribed from ${upperSymbol}`);
  });

  // Handle unsubscription from options
  socket.on('unsubscribe-options', (data: { symbol: string }) => {
    const { symbol } = data;
    const upperSymbol = symbol.toUpperCase();
    
    socket.leave(`options-flow-${upperSymbol}`);
    socket.leave(`options-unusual-${upperSymbol}`);
    
    console.log(`Client ${socket.id} unsubscribed from ${upperSymbol} options`);
  });

  // Handle disconnection
  socket.on('disconnect', () => {
    console.log(`Client disconnected: ${socket.id}`);
    
    // Clean up subscriptions
    const subs = clientSubscriptions.get(socket.id);
    if (subs) {
      subs.forEach(symbol => {
        const room = symbolRooms.get(symbol);
        if (room) {
          room.delete(socket.id);
          if (room.size === 0) {
            symbolRooms.delete(symbol);
          }
        }
      });
      clientSubscriptions.delete(socket.id);
    }
  });
});

/**
 * Simulates real-time options flow for demonstration
 * In production, this would be replaced with real data feeds
 */
function startOptionsFlowSimulation(symbol: string, socketId: string) {
  // Send mock flow data every 5-30 seconds
  const sendFlow = async () => {
    try {
      const stockData = await scraper.getStockData(symbol);
      const currentPrice = stockData.price;
      
      // Generate mock flow item
      const flowTypes = ['sweep', 'block', 'regular'];
      const aggressor = Math.random() > 0.5 ? 'buyer' : 'seller';
      const type = Math.random() > 0.5 ? 'call' : 'put';
      const strike = Math.round(currentPrice * (0.9 + Math.random() * 0.2));
      const volume = Math.floor(Math.random() * 5000) + 100;
      const openInterest = Math.floor(Math.random() * 10000) + 1000;
      
      const flowData = {
        symbol,
        timestamp: new Date().toISOString(),
        strike,
        type,
        expiration: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        volume,
        openInterest,
        volumeOIRatio: volume / openInterest,
        premiumPaid: volume * (Math.random() * 10 + 1) * 100,
        executionType: flowTypes[Math.floor(Math.random() * flowTypes.length)],
        aggressor,
        unusualScore: Math.floor(Math.random() * 10) + 1,
        bid: Math.random() * 10 + 1,
        ask: Math.random() * 10 + 2,
        last: Math.random() * 10 + 1.5,
        greeks: {
          delta: Math.random() * 0.8 + 0.1,
          gamma: Math.random() * 0.05,
          theta: -Math.random() * 0.1,
          vega: Math.random() * 0.3,
          rho: Math.random() * 0.05
        }
      };
      
      // Emit to all clients in the room
      io.to(`options-flow-${symbol}`).emit('options-flow', flowData);
      
      // Check for unusual activity
      if (flowData.unusualScore >= 7) {
        const unusualData = {
          symbol,
          score: flowData.unusualScore,
          strike: flowData.strike,
          type: flowData.type,
          flags: [
            `V/OI Ratio: ${flowData.volumeOIRatio.toFixed(1)}x`,
            `Premium: $${(flowData.premiumPaid / 1000).toFixed(0)}K`
          ]
        };
        
        io.to(`options-flow-${symbol}`).emit('unusual-activity', unusualData);
      }
      
      // Occasionally send pattern detection
      if (Math.random() > 0.8) {
        const patterns = ['sweep', 'block', 'repeat_strike', 'spread_building'];
        const pattern = {
          symbol,
          pattern: {
            type: patterns[Math.floor(Math.random() * patterns.length)],
            confidence: Math.floor(Math.random() * 30) + 70,
            description: 'Pattern detected in recent flow',
            strikes: [strike],
            totalVolume: volume * 5,
            estimatedIntent: Math.random() > 0.5 ? 'bullish' : 'bearish'
          }
        };
        
        io.to(`options-flow-${symbol}`).emit('pattern-detected', pattern);
      }
    } catch (error) {
      console.error(`Error generating flow for ${symbol}:`, error);
    }
  };
  
  // Send initial flow
  sendFlow();
  
  // Schedule periodic updates
  const interval = setInterval(() => {
    // Check if client is still connected
    if (!io.sockets.sockets.has(socketId)) {
      clearInterval(interval);
      return;
    }
    
    sendFlow();
  }, (Math.random() * 25 + 5) * 1000); // Random interval between 5-30 seconds
}

/**
 * Broadcast real-time stock price updates
 * This would be connected to a real data feed in production
 */
async function broadcastPriceUpdates() {
  for (const [symbol, clients] of symbolRooms.entries()) {
    if (clients.size === 0) continue;
    
    try {
      const stockData = await scraper.getStockData(symbol);
      
      io.to(`stock-${symbol}`).emit('price-update', {
        symbol,
        price: stockData.price,
        change: stockData.change,
        changePercent: stockData.changePercent,
        volume: stockData.volume,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      console.error(`Error broadcasting price for ${symbol}:`, error);
    }
  }
}

// Start periodic price updates (every 10 seconds for demo)
setInterval(broadcastPriceUpdates, 10000);

/**
 * Monitor for market-wide unusual activity
 * Broadcasts alerts when significant patterns are detected
 */
async function monitorMarketActivity() {
  const hotSymbols = ['SPY', 'QQQ', 'AAPL', 'TSLA', 'NVDA'];
  
  for (const symbol of hotSymbols) {
    try {
      const optionsData = await scraper.getOptionsData(symbol);
      
      // Check for extreme unusual activity
      const extremeActivity = optionsData.unusualActivity.filter(u => u.score >= 8);
      
      if (extremeActivity.length > 0) {
        io.emit('market-alert', {
          type: 'unusual-options',
          symbol,
          message: `${extremeActivity.length} extreme unusual options detected in ${symbol}`,
          activities: extremeActivity.slice(0, 3).map(a => ({
            strike: a.contract.strike,
            type: a.contract.type,
            score: a.score,
            premiumPaid: a.contract.premiumPaid,
            flags: a.flags
          })),
          timestamp: new Date().toISOString()
        });
      }
    } catch (error) {
      console.error(`Error monitoring ${symbol}:`, error);
    }
  }
}

// Start market monitoring (every 5 minutes for demo)
setInterval(monitorMarketActivity, 5 * 60 * 1000);

server.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📡 WebSocket server (Socket.IO) ready on ws://localhost:${PORT}`);
  console.log(`📊 Options flow monitoring active`);
  console.log(`🎯 Unusual activity detection enabled`);
});