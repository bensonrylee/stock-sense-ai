# 🚀 StockSense AI Deployment Guide

## Phase 4: Production Deployment

This guide covers the complete deployment process for StockSense AI after the Express → Supabase Edge Functions migration.

---

## 📋 **Prerequisites**

### Required Accounts & Keys
1. **Supabase Account**: [supabase.com](https://supabase.com)
   - Project ID: `huntkdmbjonwwsbqffuk`
   - Get your `SUPABASE_ANON_KEY` from Settings → API

2. **Stripe Account**: [stripe.com](https://stripe.com)
   - Get `STRIPE_PUBLISHABLE_KEY` from Developers → API Keys
   - Configure webhooks for subscription events

3. **Vercel Account**: [vercel.com](https://vercel.com)
   - Connect GitHub repository
   - Set up custom domain (optional)

### Local Development Setup
```bash
# Install required CLIs
npm install -g supabase vercel

# Clone repository
git clone https://github.com/yourusername/stocksense-ai.git
cd stocksense-ai

# Install dependencies
npm install
npm install --workspace=frontend
```

---

## ⚙️ **Environment Configuration**

### 1. Supabase Configuration

```bash
# Login to Supabase
supabase login

# Link your project
supabase link --project-ref huntkdmbjonwwsbqffuk

# Deploy database schema
supabase db push

# Deploy Edge Functions
supabase functions deploy stock-data
supabase functions deploy options-analysis  
supabase functions deploy market-scanner
supabase functions deploy stripe-webhook
supabase functions deploy options-flow
supabase functions deploy backtest-validator
```

### 2. Environment Variables

Update `frontend/.env.production` with your actual keys:

```env
# Supabase Configuration
VITE_SUPABASE_URL=https://huntkdmbjonwwsbqffuk.supabase.co
VITE_SUPABASE_ANON_KEY=your_actual_anon_key_here

# Stripe Configuration  
VITE_STRIPE_PUBLISHABLE_KEY=pk_live_your_actual_key_here

# Production Settings
VITE_ENV=production
VITE_ENABLE_LOGGING=false
```

### 3. Vercel Environment Variables

Set these in your Vercel project settings:

- `VITE_SUPABASE_URL` = `https://huntkdmbjonwwsbqffuk.supabase.co`
- `VITE_SUPABASE_ANON_KEY` = `[Your Anon Key]`
- `VITE_STRIPE_PUBLISHABLE_KEY` = `[Your Stripe Key]`

---

## 🧪 **Testing Before Deployment**

### 1. Run Integration Tests
```bash
# Full integration test suite
npm run test:integration

# Individual function tests
curl -X POST https://huntkdmbjonwwsbqffuk.supabase.co/functions/v1/stock-data \
  -H "Content-Type: application/json" \
  -d '{"symbol": "AAPL"}'
```

### 2. Local Build Verification
```bash
# Build production version
npm run build:production

# Preview production build locally
npm run preview:production
```

### 3. Migration Checklist
Complete the comprehensive [MIGRATION_CHECKLIST.md](./MIGRATION_CHECKLIST.md) before deployment.

---

## 🚀 **Deployment Process**

### Automated Deployment
```bash
# Run the deployment script (recommended)
./deploy.sh
```

### Manual Deployment
```bash
# 1. Build frontend
cd frontend && npm run build:production

# 2. Deploy to Vercel
vercel --prod

# 3. Deploy Supabase functions
supabase functions deploy --no-verify-jwt

# 4. Verify deployment
curl https://your-domain.vercel.app/api/health
```

---

## 🎯 **Post-Deployment Verification**

### 1. Functional Testing
- [ ] User authentication flow
- [ ] Stock data retrieval  
- [ ] Options flow real-time updates
- [ ] Unusual activity detection
- [ ] Subscription management
- [ ] Payment processing

### 2. Performance Testing
```bash
# Load test key endpoints
curl -w "@curl-format.txt" -s -o /dev/null https://your-domain.vercel.app

# Monitor function performance in Supabase dashboard
# Check Vercel analytics for frontend performance
```

### 3. Monitoring Setup
- **Supabase**: Monitor function logs and database performance
- **Vercel**: Track deployment status and analytics  
- **Stripe**: Monitor payment webhooks and events
- **Custom**: Set up alerts for unusual error rates

---

## 🔧 **Configuration Details**

### Supabase Edge Functions Configuration

Each function has specific memory and timeout requirements:

```toml
# stock-data/config.toml
[function]
memory = 256
timeout = 60

# options-analysis/config.toml  
[function]
memory = 512
timeout = 120

# market-scanner/config.toml
[function]
memory = 1024
timeout = 180
```

### Vercel Build Configuration

```json
{
  "framework": "vite",
  "buildCommand": "cd frontend && npm run build:production",
  "outputDirectory": "frontend/dist",
  "installCommand": "cd frontend && npm install"
}
```

### Database Indexes for Performance

```sql
-- Key indexes for production performance
CREATE INDEX IF NOT EXISTS idx_options_flow_symbol_time 
ON options_flow(symbol, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_unusual_activity_score_time  
ON unusual_activity(unusual_score DESC, detected_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_usage_date
ON user_usage(user_id, date DESC);
```

---

## 🎚️ **Feature Flags & Tier Management**

### Tier-based Feature Access
- **Free Tier**: 100 API calls/day, basic features
- **Pro Tier**: 2,000 API calls/day, real-time updates
- **Premium Tier**: Unlimited calls, advanced analytics

### Rate Limiting Implementation
```typescript
// Implemented in each Edge Function
const rateLimiter = new RateLimiter({
  free: 100,    // calls per day
  pro: 2000,    // calls per day  
  premium: 10000 // calls per day
});
```

---

## 📊 **Monitoring & Observability**

### Key Metrics to Monitor
1. **API Response Times**: < 2s for 95th percentile
2. **Error Rates**: < 1% for all functions
3. **Database Performance**: Query times < 100ms
4. **User Engagement**: DAU/MAU ratios
5. **Revenue Metrics**: Conversion rates

### Alerting Setup
```bash
# Set up alerts for:
# - Function timeout errors
# - Database connection failures  
# - High error rates (>5%)
# - Stripe payment failures
# - Unusual API usage spikes
```

---

## 🔄 **Rollback Procedures**

### Emergency Rollback
```bash
# 1. Immediate: Revert Vercel deployment
vercel rollback

# 2. Functions: Revert to previous version
supabase functions deploy stock-data --legacy-version

# 3. Database: Restore from backup (if needed)
supabase db dump --use-copy > backup.sql
```

### Gradual Rollback
1. **Frontend**: Use Vercel's gradual rollout feature
2. **Functions**: Deploy previous versions selectively
3. **Database**: Use feature flags to disable new features

---

## 🚨 **Troubleshooting**

### Common Issues

**Edge Function Timeouts**
```bash
# Check function logs
supabase functions logs stock-data

# Increase timeout in config.toml
[function]
timeout = 120
```

**CORS Errors**
```typescript
// Ensure proper CORS headers in functions
return new Response(JSON.stringify(data), {
  headers: {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*'
  }
});
```

**Authentication Issues**
```bash
# Verify RLS policies
supabase sql --file check-rls-policies.sql

# Check user permissions
SELECT * FROM auth.users WHERE email = 'user@example.com';
```

---

## 📈 **Performance Optimization**

### Caching Strategy
- **Stock Data**: 5s-15min based on tier
- **Static Assets**: 1 year cache with immutable headers
- **API Responses**: 60s cache for market scanner

### Database Optimization
```sql
-- Analyze query performance
EXPLAIN ANALYZE SELECT * FROM options_flow 
WHERE symbol = 'AAPL' AND timestamp > NOW() - INTERVAL '1 hour';

-- Optimize slow queries with proper indexes
```

---

## 🎉 **Go-Live Checklist**

### Final Steps
- [ ] All integration tests passing
- [ ] Performance benchmarks met
- [ ] Security audit completed  
- [ ] Monitoring and alerts configured
- [ ] Documentation updated
- [ ] Team trained on new system
- [ ] Rollback procedures tested
- [ ] Customer support notified

### Launch Day
1. **Monitor closely** for first 24 hours
2. **Have team on standby** for quick issue resolution
3. **Communicate status** to stakeholders
4. **Gather user feedback** and metrics

---

## 📞 **Support Contacts**

- **Technical Lead**: [Your Email]
- **DevOps**: [DevOps Email]  
- **Emergency**: [On-call Number]

---

**🚀 Ready for launch!** Follow this guide step by step for a successful deployment.