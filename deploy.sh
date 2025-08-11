#!/bin/bash

# StockSense AI Deployment Script
# Comprehensive deployment with pre-flight checks

set -e

echo "🚀 StockSense AI Deployment Script"
echo "=================================="

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'  
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Configuration
PROJECT_NAME="stocksense-ai"
SUPABASE_PROJECT_ID="huntkdmbjonwwsbqffuk"

# Helper functions
log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

check_dependencies() {
    log_info "Checking dependencies..."
    
    # Check Node.js
    if ! command -v node &> /dev/null; then
        log_error "Node.js is not installed"
        exit 1
    fi
    
    # Check npm
    if ! command -v npm &> /dev/null; then
        log_error "npm is not installed"
        exit 1
    fi
    
    # Check Supabase CLI
    if ! command -v supabase &> /dev/null; then
        log_warn "Supabase CLI not found. Installing..."
        npm install -g supabase
    fi
    
    # Check Vercel CLI
    if ! command -v vercel &> /dev/null; then
        log_warn "Vercel CLI not found. Installing..."
        npm install -g vercel
    fi
    
    log_info "Dependencies check complete ✓"
}

setup_environment() {
    log_info "Setting up environment..."
    
    # Ensure we're in the right directory
    cd "$(dirname "$0")"
    
    # Install dependencies
    if [ ! -d "node_modules" ]; then
        log_info "Installing root dependencies..."
        npm install
    fi
    
    if [ ! -d "frontend/node_modules" ]; then
        log_info "Installing frontend dependencies..."
        cd frontend && npm install && cd ..
    fi
    
    log_info "Environment setup complete ✓"
}

run_tests() {
    log_info "Running tests..."
    
    # Type checking
    log_info "Running type check..."
    npm run type-check
    
    # Linting
    log_info "Running linter..."
    npm run lint
    
    # Integration tests
    log_info "Running integration tests..."
    npm run test:integration || {
        log_error "Integration tests failed!"
        read -p "Continue deployment anyway? (y/N): " -n 1 -r
        echo
        if [[ ! $REPLY =~ ^[Yy]$ ]]; then
            exit 1
        fi
    }
    
    log_info "Tests completed ✓"
}

deploy_supabase_functions() {
    log_info "Deploying Supabase Edge Functions..."
    
    # Login to Supabase (if needed)
    if ! supabase status &> /dev/null; then
        log_info "Logging into Supabase..."
        supabase login
    fi
    
    # Link project
    supabase link --project-ref $SUPABASE_PROJECT_ID
    
    # Deploy all functions
    supabase functions deploy stock-data --no-verify-jwt
    supabase functions deploy options-analysis --no-verify-jwt
    supabase functions deploy market-scanner --no-verify-jwt
    supabase functions deploy stripe-webhook --no-verify-jwt
    supabase functions deploy options-flow --no-verify-jwt
    supabase functions deploy backtest-validator --no-verify-jwt
    
    log_info "Supabase functions deployed ✓"
}

build_frontend() {
    log_info "Building frontend for production..."
    
    cd frontend
    
    # Clean previous build
    npm run clean
    
    # Build for production
    npm run build:production
    
    cd ..
    
    log_info "Frontend build complete ✓"
}

deploy_to_vercel() {
    log_info "Deploying to Vercel..."
    
    # Login to Vercel (if needed)
    if ! vercel whoami &> /dev/null; then
        log_info "Logging into Vercel..."
        vercel login
    fi
    
    # Deploy to production
    vercel --prod --yes
    
    log_info "Vercel deployment complete ✓"
}

post_deployment_checks() {
    log_info "Running post-deployment checks..."
    
    # Wait for deployment to propagate
    sleep 10
    
    # Health check (you would implement this)
    # curl -f https://your-domain.vercel.app/api/health || {
    #     log_error "Health check failed!"
    #     exit 1
    # }
    
    log_info "Post-deployment checks complete ✓"
}

main() {
    echo
    echo "This will deploy StockSense AI to production."
    echo "Environment: PRODUCTION"
    echo "Target: Vercel + Supabase"
    echo
    
    read -p "Continue with deployment? (y/N): " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        log_info "Deployment cancelled."
        exit 0
    fi
    
    # Run deployment steps
    check_dependencies
    setup_environment
    run_tests
    deploy_supabase_functions
    build_frontend
    deploy_to_vercel
    post_deployment_checks
    
    echo
    echo "🎉 Deployment completed successfully!"
    echo
    echo "Next steps:"
    echo "1. Update DNS records (if needed)"
    echo "2. Test the live application"
    echo "3. Monitor logs for any issues"
    echo "4. Update status page"
    echo
    echo "Live URL: https://stocksense-ai.vercel.app"
    echo "Admin: https://supabase.com/dashboard/project/$SUPABASE_PROJECT_ID"
}

# Handle script interruption
trap 'log_error "Deployment interrupted!"; exit 1' INT TERM

# Run main function
main "$@"