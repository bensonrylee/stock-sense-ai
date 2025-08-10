# 📈 StockSense AI

**Professional-grade options flow analysis platform with real-time unusual activity detection**

A comprehensive full-stack application that monitors options markets for institutional-level trading patterns, unusual activity, and provides actionable trading intelligence.

## 🚀 Features

### Core Analytics
- **Real-time Options Flow**: Live monitoring of options trades with institutional pattern detection
- **Unusual Activity Detection**: Advanced scoring system (1-10) identifying anomalous trading patterns
- **Smart Money Analysis**: Differentiates institutional vs retail flow using order characteristics
- **Pattern Recognition**: Detects sweeps, blocks, spread building, and rolling strategies
- **Greeks Calculation**: Full Black-Scholes implementation for Delta, Gamma, Theta, Vega, Rho

### Advanced Intelligence
- **IV Skew Analysis**: Measures implied volatility across strike prices
- **Historical Outcomes**: Tracks performance of unusual activity patterns
- **Market-wide Scanning**: Cross-symbol unusual activity monitoring
- **Premium Flow Tracking**: Volume-weighted premium tracking with institutional size thresholds

### User Features
- **Custom Watchlists**: Multi-symbol monitoring with real-time alerts
- **Subscription Tiers**: Free, Pro ($49/mo), Premium ($149/mo) with feature gating
- **Real-time Notifications**: Browser, email, and webhook alert delivery
- **API Access**: RESTful API with usage-based billing

## 🏗️ Architecture

### Backend Stack
- **Node.js + Express + TypeScript**: High-performance API server
- **Socket.IO**: Real-time WebSocket communication
- **Supabase**: PostgreSQL database with Row Level Security
- **Stripe**: Subscription billing and payment processing
- **Yahoo Finance API**: Live market data integration

### Frontend Stack
- **React 18 + TypeScript**: Modern reactive UI
- **Vite**: Lightning-fast development and builds
- **TanStack Query**: Advanced data fetching and caching
- **Recharts**: Professional financial charting
- **Socket.IO Client**: Real-time data streaming

### Database Schema
- **Options Contracts**: Complete options chain storage with Greeks
- **Unusual Activity**: Scored activity with outcome tracking
- **Pattern Detection**: Algorithmic pattern identification
- **User Management**: Profiles, subscriptions, feature access
- **Usage Tracking**: API billing and rate limiting

## 🔥 Options Analysis Engine

### Unusual Activity Detection
```typescript
// Real scoring algorithm considers:
- Volume/OI Ratio: > 5x with volume > 500 = High score
- Premium Size: > $1M = Institutional level
- OTM Positioning: Far out-of-money with high volume
- IV Rank: Options pricing in significant moves
- Execution Type: Sweeps, blocks, coordinated activity
- Smart Money Indicators: Order quality, timing, hidden liquidity
```

### Pattern Recognition
- **Sweeps**: Multiple orders hitting exchanges within 30 seconds
- **Blocks**: Single large institutional orders (>$500K premium)
- **Spread Building**: Coordinated multi-strike positioning
- **Repeat Strikes**: Same strike hit 5+ times indicating conviction
- **Rolling**: Position adjustments across strikes/expirations

### Greeks Implementation
Full Black-Scholes model with:
- **Delta**: Price sensitivity (0-1 for calls, -1-0 for puts)
- **Gamma**: Delta sensitivity (convexity measure)
- **Theta**: Time decay (daily premium erosion)
- **Vega**: Volatility sensitivity (IV impact)
- **Rho**: Interest rate sensitivity

## 🎯 API Endpoints

### Options Analytics
```bash
GET /api/options/:symbol/chain      # Complete options chain with Greeks
GET /api/options/:symbol/unusual    # Scored unusual activity
GET /api/options/:symbol/flow       # Real-time options flow
GET /api/options/:symbol/analysis   # Full analysis with recommendations
GET /api/market/unusual             # Market-wide unusual activity
```

### Stock Data
```bash
GET /api/stock/:symbol              # Real-time stock data
GET /api/stock/:symbol/history      # Historical price data
GET /api/search?q=symbol            # Symbol search
GET /api/trending                   # Trending stocks
```

### User Management
```bash
POST /api/auth/login                # User authentication
GET /api/user/watchlists           # User watchlists
POST /api/user/alerts              # Alert configurations
GET /api/user/usage                # API usage tracking
```

## 💰 Subscription Plans

### Free Tier
- Basic unusual activity (score 6+)
- 100 real-time flow updates/month
- 5 custom alerts
- Limited historical data

### Pro Tier - $49/month
- Real-time options flow
- Advanced pattern detection
- 1,000 API calls/month
- 10 watchlists
- Email alerts
- 30-day historical analysis

### Premium Tier - $149/month
- All Pro features
- Unlimited watchlists
- 10,000 API calls/month
- Custom webhooks
- 1-year historical analysis
- Market scanner
- Options backtesting
- Priority support

## 🚀 Quick Start

### Prerequisites
- Node.js 20+
- Supabase account
- Stripe account (for payments)

### Installation

1. **Clone and setup:**
```bash
git clone https://github.com/yourusername/stocksense-ai.git
cd stocksense-ai
```

2. **Database setup:**
```bash
# Execute supabase_schema.sql in your Supabase SQL editor
# This creates all tables, RLS policies, and functions
```

3. **Environment setup:**
```bash
# Backend .env
cp backend/.env.example backend/.env
# Add your Supabase and Stripe credentials

# Frontend .env
cp frontend/.env.example frontend/.env
# Add your frontend environment variables
```

4. **Install dependencies:**
```bash
# Backend
cd backend && npm install

# Frontend
cd ../frontend && npm install
```

5. **Run the application:**
```bash
# Start backend
cd backend && npm run dev

# Start frontend (new terminal)
cd frontend && npm run dev
```

### Docker Deployment
```bash
docker-compose up
```

## 🔧 Environment Variables

### Backend (.env)
```bash
PORT=3001
NODE_ENV=development
FRONTEND_URL=http://localhost:5173

# Supabase
SUPABASE_URL=your_supabase_url
SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key

# Stripe
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

### Frontend (.env)
```bash
VITE_API_URL=http://localhost:3001
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_anon_key
VITE_STRIPE_PUBLISHABLE_KEY=pk_test_...
```

## 📊 Key Components

### OptionsFlow Component
- Real-time options flow table
- WebSocket integration
- Pattern detection display
- Filtering and search
- Browser notifications

### UnusualActivity Component
- Card-based activity display
- Severity scoring (🔥 8+, ⚡ 6+)
- Smart money confidence meter
- Historical context and outcomes
- Market sentiment analysis

### Database Service
- Persistent unusual activity storage
- Usage tracking for billing
- Feature access control
- Performance analytics

### Stripe Integration
- Subscription management
- Webhook processing
- Feature gating
- Billing portal

## 🛡️ Security Features

- **Row Level Security (RLS)** on all user tables
- **JWT Authentication** via Supabase
- **Stripe Webhook Verification**
- **Rate Limiting** by subscription tier
- **Feature Access Control**
- **API Usage Tracking**

## 📈 Performance

- **Real-time Updates**: Sub-second options flow delivery
- **Caching**: Multi-layer caching for optimal performance
- **Database Indexing**: Optimized queries for large datasets
- **WebSocket Management**: Efficient client connection handling
- **Rate Limiting**: Prevents abuse and ensures fair usage

## 🔍 Monitoring

- **Unusual Activity Tracking**: Historical outcome measurement
- **API Performance**: Response time monitoring
- **Usage Analytics**: Billing and feature usage tracking
- **Error Handling**: Comprehensive error logging
- **Health Checks**: Application status monitoring

## 📚 Documentation

- **API Documentation**: Complete endpoint documentation
- **Database Schema**: Comprehensive data model
- **Deployment Guide**: Production deployment instructions
- **Architecture Overview**: System design documentation

## 🤝 Contributing

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- Yahoo Finance for market data
- Supabase for backend infrastructure  
- Stripe for payment processing
- The options trading community for feedback and testing

---

**⚠️ Disclaimer**: This software is for educational and informational purposes only. Not financial advice. Trading involves risk of loss.