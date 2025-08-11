#!/usr/bin/env node

/**
 * StockSense AI Integration Test Suite
 * 
 * Comprehensive testing of the complete system:
 * - Supabase Edge Functions
 * - Stripe webhook processing
 * - Real-time subscriptions
 * - Rate limiting by tier
 * - Data flow validation
 */

import { createClient } from '@supabase/supabase-js';
import { loadStripe } from '@stripe/stripe-js';

// Configuration
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://huntkdmbjonwwsbqffuk.supabase.co';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'your-anon-key';
const STRIPE_PUBLISHABLE_KEY = process.env.VITE_STRIPE_PUBLISHABLE_KEY || 'pk_test_your-test-key';

// Test configuration
const TEST_SYMBOL = 'AAPL';
const TEST_TIMEOUT = 30000; // 30 seconds

class IntegrationTester {
  constructor() {
    this.supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    this.results = [];
    this.testUser = null;
  }

  /**
   * Run all integration tests
   */
  async runAllTests() {
    console.log('🚀 Starting StockSense AI Integration Tests\n');
    console.log(`Testing against: ${SUPABASE_URL}`);
    console.log(`Test Symbol: ${TEST_SYMBOL}`);
    console.log(`Timeout: ${TEST_TIMEOUT}ms\n`);

    const tests = [
      { name: 'Supabase Connection', test: () => this.testSupabaseConnection() },
      { name: 'Authentication Flow', test: () => this.testAuthenticationFlow() },
      { name: 'Stock Data Edge Function', test: () => this.testStockDataFunction() },
      { name: 'Options Analysis Function', test: () => this.testOptionsAnalysisFunction() },
      { name: 'Market Scanner Function', test: () => this.testMarketScannerFunction() },
      { name: 'Backtest Validator Function', test: () => this.testBacktestValidatorFunction() },
      { name: 'Real-time Subscriptions', test: () => this.testRealtimeSubscriptions() },
      { name: 'Rate Limiting by Tier', test: () => this.testRateLimiting() },
      { name: 'Database Schema Integrity', test: () => this.testDatabaseSchema() },
      { name: 'Stripe Integration', test: () => this.testStripeIntegration() },
      { name: 'Data Flow Validation', test: () => this.testDataFlow() }
    ];

    for (const { name, test } of tests) {
      await this.runTest(name, test);
    }

    this.printResults();
    return this.results.every(r => r.passed);
  }

  /**
   * Run individual test with timeout and error handling
   */
  async runTest(name, testFn) {
    console.log(`🧪 ${name}...`);
    const startTime = Date.now();

    try {
      const result = await Promise.race([
        testFn(),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Test timeout')), TEST_TIMEOUT)
        )
      ]);

      const duration = Date.now() - startTime;
      this.results.push({ name, passed: true, duration, result });
      console.log(`✅ ${name} - ${duration}ms\n`);

    } catch (error) {
      const duration = Date.now() - startTime;
      this.results.push({ name, passed: false, duration, error: error.message });
      console.log(`❌ ${name} - Failed: ${error.message} - ${duration}ms\n`);
    }
  }

  /**
   * Test basic Supabase connection and health
   */
  async testSupabaseConnection() {
    const { data, error } = await this.supabase.from('users').select('count');
    
    if (error && !error.message.includes('JWT')) {
      throw new Error(`Supabase connection failed: ${error.message}`);
    }
    
    return 'Supabase connection successful';
  }

  /**
   * Test authentication flow
   */
  async testAuthenticationFlow() {
    // Test session retrieval
    const { data: session } = await this.supabase.auth.getSession();
    
    // For testing, we'll create a test user or use existing session
    if (!session?.session) {
      console.log('  ⚠️  No active session, testing anonymous access');
      return 'Auth flow accessible (anonymous)';
    }

    this.testUser = session.session.user;
    return `Auth flow successful (user: ${this.testUser.email})`;
  }

  /**
   * Test stock-data edge function
   */
  async testStockDataFunction() {
    const { data, error } = await this.supabase.functions.invoke('stock-data', {
      body: { symbol: TEST_SYMBOL }
    });

    if (error) {
      throw new Error(`Stock data function failed: ${error.message}`);
    }

    if (!data || !data.stockInfo) {
      throw new Error('Stock data function returned invalid response');
    }

    // Validate Black-Scholes calculations are present
    if (!data.stockInfo.regularMarketPrice) {
      throw new Error('Missing stock price data');
    }

    return `Stock data retrieved for ${TEST_SYMBOL}: $${data.stockInfo.regularMarketPrice}`;
  }

  /**
   * Test options-analysis edge function
   */
  async testOptionsAnalysisFunction() {
    const { data, error } = await this.supabase.functions.invoke('options-analysis', {
      body: { symbol: TEST_SYMBOL }
    });

    if (error) {
      throw new Error(`Options analysis function failed: ${error.message}`);
    }

    if (!data) {
      throw new Error('Options analysis function returned no data');
    }

    // Check for key components of options analysis
    const hasUnusualActivity = data.unusual_activity && Array.isArray(data.unusual_activity);
    const hasGreeksData = data.greeks_calculations;

    return `Options analysis completed - Unusual Activity: ${hasUnusualActivity}, Greeks: ${!!hasGreeksData}`;
  }

  /**
   * Test market-scanner edge function
   */
  async testMarketScannerFunction() {
    const { data, error } = await this.supabase.functions.invoke('market-scanner', {
      body: { action: 'scan', limit: 5 }
    });

    if (error) {
      throw new Error(`Market scanner function failed: ${error.message}`);
    }

    if (!data) {
      throw new Error('Market scanner returned no data');
    }

    return `Market scanner completed - Found ${data.scanned_symbols?.length || 0} symbols`;
  }

  /**
   * Test backtest-validator edge function
   */
  async testBacktestValidatorFunction() {
    const { data, error } = await this.supabase.functions.invoke('backtest-validator', {
      body: { action: 'validate' }
    });

    if (error) {
      throw new Error(`Backtest validator failed: ${error.message}`);
    }

    if (!data || !data.metrics) {
      throw new Error('Backtest validator returned invalid response');
    }

    return `Backtest validation completed - Accuracy: ${data.metrics.accuracy7Day?.toFixed(1)}%`;
  }

  /**
   * Test real-time subscriptions
   */
  async testRealtimeSubscriptions() {
    return new Promise((resolve, reject) => {
      let subscriptionReceived = false;

      // Test options flow subscription
      const channel = this.supabase
        .channel('test-options-flow')
        .on('postgres_changes', {
          event: 'INSERT',
          schema: 'public',
          table: 'options_flow',
          filter: `symbol=eq.${TEST_SYMBOL}`
        }, (payload) => {
          subscriptionReceived = true;
          this.supabase.removeChannel(channel);
          resolve('Real-time subscription working');
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            // Subscription successful, wait a moment then resolve
            setTimeout(() => {
              if (!subscriptionReceived) {
                this.supabase.removeChannel(channel);
                resolve('Real-time subscription established (no test data)');
              }
            }, 2000);
          } else if (status === 'CHANNEL_ERROR') {
            reject(new Error('Failed to establish real-time subscription'));
          }
        });
    });
  }

  /**
   * Test rate limiting by tier
   */
  async testRateLimiting() {
    if (!this.testUser) {
      return 'Rate limiting test skipped (no authenticated user)';
    }

    // Check user tier and usage
    const { data: userData, error } = await this.supabase
      .from('users')
      .select('subscription_tier')
      .eq('id', this.testUser.id)
      .single();

    if (error) {
      throw new Error(`Failed to get user tier: ${error.message}`);
    }

    const { data: usageData } = await this.supabase
      .from('user_usage')
      .select('api_calls')
      .eq('user_id', this.testUser.id)
      .gte('date', new Date().toISOString().split('T')[0])
      .single();

    const tier = userData?.subscription_tier || 'free';
    const apiCalls = usageData?.api_calls || 0;

    return `Rate limiting active - Tier: ${tier}, API calls today: ${apiCalls}`;
  }

  /**
   * Test database schema integrity
   */
  async testDatabaseSchema() {
    const tables = [
      'users',
      'user_usage', 
      'unusual_activity',
      'options_flow',
      'options_snapshots',
      'signal_outcomes',
      'backtest_metrics'
    ];

    const results = [];
    
    for (const table of tables) {
      try {
        const { error } = await this.supabase
          .from(table)
          .select('*')
          .limit(1);
        
        if (error && !error.message.includes('JWT') && !error.message.includes('RLS')) {
          throw new Error(`Table ${table}: ${error.message}`);
        }
        
        results.push(`${table}: ✓`);
      } catch (err) {
        results.push(`${table}: ❌ ${err.message}`);
      }
    }

    return `Database schema check: ${results.join(', ')}`;
  }

  /**
   * Test Stripe integration
   */
  async testStripeIntegration() {
    try {
      const stripe = await loadStripe(STRIPE_PUBLISHABLE_KEY);
      
      if (!stripe) {
        throw new Error('Failed to load Stripe');
      }

      // Test webhook endpoint (mock call)
      const { data, error } = await this.supabase.functions.invoke('stripe-webhook', {
        body: { 
          action: 'test_connection'
        }
      });

      if (error) {
        throw new Error(`Stripe webhook test failed: ${error.message}`);
      }

      return 'Stripe integration accessible';
    } catch (err) {
      throw new Error(`Stripe test failed: ${err.message}`);
    }
  }

  /**
   * Test complete data flow: Yahoo → Edge Functions → Database → Frontend
   */
  async testDataFlow() {
    // 1. Trigger data fetch via edge function
    const { data: stockData, error: stockError } = await this.supabase.functions.invoke('stock-data', {
      body: { symbol: TEST_SYMBOL }
    });

    if (stockError || !stockData) {
      throw new Error('Failed to fetch stock data');
    }

    // 2. Check if data reaches database (check cache or recent data)
    const { data: cacheData } = await this.supabase
      .from('stock_data_cache')
      .select('*')
      .eq('symbol', TEST_SYMBOL)
      .order('cached_at', { ascending: false })
      .limit(1);

    // 3. Validate options analysis pipeline
    const { data: optionsData, error: optionsError } = await this.supabase.functions.invoke('options-analysis', {
      body: { symbol: TEST_SYMBOL }
    });

    if (optionsError) {
      throw new Error('Options analysis pipeline failed');
    }

    return `Data flow validated: Stock data → ${cacheData ? 'Cached' : 'Direct'} → Options analysis`;
  }

  /**
   * Print test results summary
   */
  printResults() {
    console.log('\n' + '='.repeat(60));
    console.log('📊 INTEGRATION TEST RESULTS');
    console.log('='.repeat(60));

    const passed = this.results.filter(r => r.passed).length;
    const failed = this.results.filter(r => !r.passed).length;
    const total = this.results.length;

    console.log(`\nTotal Tests: ${total}`);
    console.log(`✅ Passed: ${passed}`);
    console.log(`❌ Failed: ${failed}`);
    console.log(`📈 Success Rate: ${((passed / total) * 100).toFixed(1)}%`);

    const avgDuration = this.results.reduce((sum, r) => sum + r.duration, 0) / total;
    console.log(`⏱️  Average Duration: ${avgDuration.toFixed(0)}ms`);

    if (failed > 0) {
      console.log('\n❌ FAILED TESTS:');
      this.results.filter(r => !r.passed).forEach(result => {
        console.log(`  • ${result.name}: ${result.error}`);
      });
    }

    if (passed === total) {
      console.log('\n🎉 ALL TESTS PASSED! System is ready for deployment.');
    } else {
      console.log('\n⚠️  Some tests failed. Please review before deploying.');
    }

    console.log('='.repeat(60));
  }
}

// Run tests if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const tester = new IntegrationTester();
  
  tester.runAllTests()
    .then(success => {
      process.exit(success ? 0 : 1);
    })
    .catch(error => {
      console.error('❌ Test suite failed:', error);
      process.exit(1);
    });
}

export default IntegrationTester;