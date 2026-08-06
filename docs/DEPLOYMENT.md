# HRMS Ultimate Enterprise - Deployment Guide

## Table of Contents

- [Prerequisites](#prerequisites)
- [Environment Setup](#environment-setup)
- [Database Setup](#database-setup)
- [Local Development](#local-development)
- [Production Deployment](#production-deployment)
- [Docker Deployment](#docker-deployment)
- [Kubernetes Deployment](#kubernetes-deployment)
- [Cloud Deployment](#cloud-deployment)
- [SSL/TLS Configuration](#ssltls-configuration)
- [Domain Configuration](#domain-configuration)
- [Environment Variables](#environment-variables)
- [Scaling Strategies](#scaling-strategies)
- [Backup and Restore](#backup-and-restore)
- [Disaster Recovery](#disaster-recovery)
- [Rolling Updates](#rolling-updates)

## Prerequisites

### System Requirements

#### Development Environment

- **Operating System**: Windows 10/11, macOS 12+, or Ubuntu 20.04+
- **RAM**: Minimum 8GB, Recommended 16GB
- **Disk Space**: Minimum 20GB free space
- **CPU**: Minimum 4 cores

#### Production Environment

- **RAM**: Minimum 16GB, Recommended 32GB+
- **Disk Space**: Minimum 100GB SSD
- **CPU**: Minimum 8 cores
- **Network**: 1 Gbps

### Required Software

| Software       | Version  | Purpose                 |
| -------------- | -------- | ----------------------- |
| Node.js        | 20.x LTS | JavaScript runtime      |
| pnpm           | 8.14+    | Package manager         |
| PostgreSQL     | 16.x     | Database server         |
| Redis          | 7.x      | Cache server            |
| Docker         | 24.x     | Containerization        |
| Docker Compose | 2.x      | Container orchestration |
| Git            | 2.x      | Version control         |

### Optional Software

| Software              | Version | Purpose                    |
| --------------------- | ------- | -------------------------- |
| Kubernetes (kubectl)  | 1.28+   | Container orchestration    |
| Helm                  | 3.x     | Kubernetes package manager |
| Terraform             | 1.6+    | Infrastructure as Code     |
| AWS CLI / gcloud / az | Latest  | Cloud provider CLI         |

## Environment Setup

### 1. Install Node.js and pnpm

```bash
# Install Node.js 20 LTS
# Visit: https://nodejs.org/

# Verify installation
node --version  # Should output v20.x.x

# Install pnpm globally
npm install -g pnpm@8.14.0

# Verify pnpm installation
pnpm --version  # Should output 8.14.0
```

### 2. Clone Repository

```bash
# Clone the repository
git clone https://github.com/your-org/hrms-enterprise.git
cd hrms-enterprise

# Install dependencies
pnpm install
```

### 3. Install PostgreSQL

#### Using Docker (Recommended for Development)

```bash
# PostgreSQL is included in docker-compose.yml
docker-compose --env-file .env.local up -d postgres

# Verify PostgreSQL is running
docker ps | grep postgres
```

#### Using Native Installation (Production)

```bash
# Ubuntu/Debian
sudo apt update
sudo apt install postgresql-16 postgresql-contrib-16

# macOS
brew install postgresql@16

# Windows
# Download from: https://www.postgresql.org/download/windows/

# Start PostgreSQL service
sudo systemctl start postgresql
sudo systemctl enable postgresql

# Create database and user
sudo -u postgres psql
CREATE DATABASE hrms_db;
CREATE USER hrms_user WITH ENCRYPTED PASSWORD 'secure_password';
GRANT ALL PRIVILEGES ON DATABASE hrms_db TO hrms_user;
\q
```

### 4. Install Redis

#### Using Docker (Recommended for Development)

```bash
# Redis is included in docker-compose.yml
docker-compose --env-file .env.local up -d redis

# Verify Redis is running
docker ps | grep redis
```

#### Using Native Installation (Production)

```bash
# Ubuntu/Debian
sudo apt install redis-server

# macOS
brew install redis

# Start Redis service
sudo systemctl start redis-server
sudo systemctl enable redis-server

# Test Redis connection
redis-cli ping  # Should return PONG
```

## Database Setup

### 1. Configure Database Connection

Create a local-only `.env.local` file in the repository root:

```bash
# From the repository root
cp .env.example .env.local

# Edit .env.local
nano .env.local
```

Add database configuration:

```env
DATABASE_URL="postgresql://hrms_user:secure_password@localhost:5432/hrms_db?schema=public"
```

### 2. Generate Prisma Client

```bash
# From apps/api directory
pnpm db:generate

# This generates TypeScript types from schema.prisma
```

### 3. Run Database Migrations

```bash
# Create and apply migrations
pnpm db:migrate

# This creates tables, indexes, and constraints
```

### 4. Seed Database (Optional)

```bash
# Seed with sample data
pnpm db:seed

# This creates:
# - Super admin user using SEED_SUPER_ADMIN_EMAIL / SEED_SUPER_ADMIN_PASSWORD
# - Sample company
# - Sample roles and permissions
# - Sample employees
```

### 5. Verify Database

```bash
# Open Prisma Studio (Database GUI)
pnpm db:studio

# Opens on http://localhost:5555
# Browse and verify data
```

## Local Development

### Start All Services

```bash
# From project root

# Method 1: Using Docker Compose (Recommended)
docker-compose --env-file .env.local up -d

# Method 2: Using Turborepo (All apps)
pnpm dev

# Method 3: Individual services
cd apps/api && pnpm dev      # API on port 3000
cd apps/web && pnpm dev      # Web on port 5173
cd apps/mobile && pnpm start # Mobile app
```

### Access Applications

- **API Server**: http://localhost:3000
- **API Documentation**: http://localhost:3000/api/docs
- **Web Application**: http://localhost:5173
- **Mobile Application**: Scan QR code with Expo Go app

### Development Workflow

```bash
# Watch mode - auto-restart on changes
cd apps/api
pnpm dev

# Run tests
pnpm test

# Run tests in watch mode
pnpm test:watch

# Check code quality
pnpm lint

# Format code
pnpm format
```

## Production Deployment

### Pre-deployment Checklist

- [ ] All tests passing (`pnpm test`)
- [ ] No linting errors (`pnpm lint`)
- [ ] Environment variables configured
- [ ] Database migrations applied
- [ ] SSL certificates obtained
- [ ] Domain DNS configured
- [ ] Backup strategy in place
- [ ] Monitoring configured

### Build for Production

```bash
# From project root
pnpm build

# This builds:
# - API: Compiled JavaScript in apps/api/dist
# - Web: Static files in apps/web/dist
# - Mobile: Production APK/IPA
```

### Environment Configuration

Create production `.env` file:

```env
NODE_ENV=production

# Database
DATABASE_URL="postgresql://hrms_user:STRONG_PASSWORD@prod-db.example.com:5432/hrms_db?schema=public&connection_limit=20"

# Redis
REDIS_HOST=prod-redis.example.com
REDIS_PORT=6379
REDIS_PASSWORD=STRONG_REDIS_PASSWORD

# JWT
JWT_SECRET=VERY_STRONG_RANDOM_SECRET_KEY_CHANGE_THIS
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d

# API
API_PORT=3000
API_PREFIX=api/v1
API_DOMAIN=https://api.hrms.com

# CORS
CORS_ORIGINS=https://app.hrms.com,https://hrms.com

# File Upload
MAX_FILE_SIZE=10485760
UPLOAD_DESTINATION=/var/uploads

# Email (SendGrid/AWS SES)
EMAIL_FROM=noreply@hrms.com
SENDGRID_API_KEY=<set-sendgrid-api-key-in-secret-manager>

# Storage (AWS S3)
AWS_REGION=us-east-1
AWS_BUCKET=hrms-prod-files
AWS_ACCESS_KEY_ID=<set-aws-access-key-id-in-secret-manager>
AWS_SECRET_ACCESS_KEY=<set-secret-value-in-secret-manager>

# Monitoring
SENTRY_DSN=https://<set-secret-value-in-secret-manager>@sentry.io/<set-secret-value-in-secret-manager>
MONITORING_ENDPOINT_TOKEN=<set-monitoring-bearer-token-in-secret-manager>
OTEL_ENABLED=true
OTEL_SERVICE_NAME=hrms-api
OTEL_TRACE_SAMPLE_RATIO=0.1
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel-collector.monitoring.example.com/v1/traces
OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer <set-otel-token-in-secret-manager>

# Rate Limiting
RATE_LIMIT_TTL=60
RATE_LIMIT_MAX=100
```

### Start Production Server

```bash
# Using Node.js directly
cd apps/api
NODE_ENV=production node dist/main.js

# Using PM2 (Recommended)
npm install -g pm2
pm2 start dist/main.js --name hrms-api -i max
pm2 save
pm2 startup
```

## Docker Deployment

### Build Docker Images

```bash
# Build API image
docker build -f apps/api/Dockerfile -t hrms-api:${GIT_SHA} .

# Build Web image
docker build -f apps/web/Dockerfile -t hrms-web:${GIT_SHA} .

# Verify images
docker images | grep hrms
```

### API Dockerfile

```dockerfile
# apps/api/Dockerfile
FROM node:20-alpine AS builder

WORKDIR /app

# Install pnpm
RUN npm install -g pnpm@8.14.0

# Copy package files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code
COPY apps/api ./apps/api
COPY tsconfig.base.json ./

# Generate Prisma client
WORKDIR /app/apps/api
RUN pnpm db:generate

# Build application
RUN pnpm build

# Production stage
FROM node:20-alpine

WORKDIR /app

# Install pnpm
RUN npm install -g pnpm@8.14.0

# Copy package files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/

# Install production dependencies only
RUN pnpm install --prod --frozen-lockfile

# Copy built application
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/prisma ./apps/api/prisma
COPY --from=builder /app/apps/api/node_modules/.prisma ./apps/api/node_modules/.prisma

WORKDIR /app/apps/api

EXPOSE 3000

CMD ["node", "dist/main.js"]
```

### Web Dockerfile

```dockerfile
# apps/web/Dockerfile
FROM node:20-alpine AS builder

WORKDIR /app

# Install pnpm
RUN npm install -g pnpm@8.14.0

# Copy package files
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code
COPY apps/web ./apps/web
COPY tsconfig.base.json ./

# Build application
WORKDIR /app/apps/web
RUN pnpm build

# Production stage - Nginx
FROM nginx:alpine

# Copy built files
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html

# Copy nginx configuration
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
```

### Docker Compose Production

Use `docker-compose.prod.yml` only for the application tier. Production Docker
Compose deployments require externally managed PostgreSQL and Redis services.
If you need enterprise HA for the full stack, use Kubernetes with managed or
replicated data services instead of self-hosted singleton containers.

```yaml
# docker-compose.prod.yml
version: '3.8'

services:
  api:
    image: hrms-api:${GIT_SHA}
    restart: always
    environment:
      NODE_ENV: production
      APP_BASE_URL: https://app.hrms.example
      DATABASE_URL: ${DATABASE_URL}
      REDIS_HOST: ${REDIS_HOST}
      REDIS_PORT: ${REDIS_PORT:-6379}
      REDIS_PASSWORD: ${REDIS_PASSWORD}
      JWT_SECRET: ${JWT_SECRET}
      JWT_REFRESH_SECRET: ${JWT_REFRESH_SECRET}
      JWT_RESET_SECRET: ${JWT_RESET_SECRET}
    ports:
      - '3000:3000'
    volumes:
      - uploads:/app/uploads
    healthcheck:
      test: ['CMD', 'curl', '-f', 'http://localhost:3000/api/v1/health']
      interval: 30s
      timeout: 10s
      retries: 3

  web:
    image: hrms-web:${GIT_SHA}
    restart: always
    depends_on:
      - api
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - ./ssl:/etc/nginx/ssl:ro
    environment:
      VITE_API_URL: https://api.hrms.com

volumes:
  uploads:
```

### Deploy with Docker Compose

```bash
# Create .env file with secrets
cat > .env.prod << EOF
DATABASE_URL=postgresql://hrms_user:STRONG_DB_PASSWORD@prod-db.example.internal:5432/hrms_db?schema=public&sslmode=require
REDIS_HOST=prod-redis.example.internal
REDIS_PASSWORD=STRONG_REDIS_PASSWORD
JWT_SECRET=VERY_STRONG_JWT_SECRET
JWT_REFRESH_SECRET=VERY_STRONG_JWT_REFRESH_SECRET
JWT_RESET_SECRET=VERY_STRONG_JWT_RESET_SECRET
APP_BASE_URL=https://app.hrms.example
EOF

# Start services
docker-compose -f docker-compose.prod.yml up -d

# View logs
docker-compose -f docker-compose.prod.yml logs -f

# Check status
docker-compose -f docker-compose.prod.yml ps
```

## Kubernetes Deployment

### Prerequisites

```bash
# Install kubectl
curl -LO "https://dl.k8s.io/release/$(curl -L -s https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
chmod +x kubectl
sudo mv kubectl /usr/local/bin/

# Verify kubectl
kubectl version --client

# Connect to cluster
kubectl config use-context your-cluster
```

### Kubernetes Manifests

#### Namespace

```yaml
# infrastructure/kubernetes/namespace.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: hrms-production
```

#### ConfigMap

```yaml
# infrastructure/kubernetes/configmap.yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: hrms-config
  namespace: hrms-production
data:
  NODE_ENV: 'production'
  API_PREFIX: 'api/v1'
  REDIS_HOST: 'prod-redis.example.internal'
  REDIS_PORT: '6379'
```

#### External Secrets

```yaml
# infrastructure/kubernetes/external-secrets.yaml
apiVersion: external-secrets.io/v1beta1
kind: ExternalSecret
metadata:
  name: hrms-api-secrets-sync
spec:
  refreshInterval: 1h
  secretStoreRef:
    kind: ClusterSecretStore
    name: hrms-secrets-store
  target:
    name: hrms-api-secrets
  data:
    - secretKey: DATABASE_URL
      remoteRef:
        key: hrms/production/api
        property: DATABASE_URL
    - secretKey: JWT_SECRET
      remoteRef:
        key: hrms/production/api
        property: JWT_SECRET
```

#### Managed Data Services

```yaml
# Production clusters should consume managed PostgreSQL and Redis endpoints
# through Secrets and ConfigMaps rather than deploying singleton stateful
# services in-cluster.
# The self-hosted Postgres/Redis manifests under
# infrastructure/kubernetes/non-production/ are for fallback use only and are
# not a supported enterprise production topology.
```

#### API Deployment

```yaml
# infrastructure/kubernetes/api-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: hrms-api
  namespace: hrms-production
spec:
  replicas: 3
  selector:
    matchLabels:
      app: hrms-api
  template:
    metadata:
      labels:
        app: hrms-api
    spec:
      containers:
        - name: api
          image: your-registry/hrms-api:${GIT_SHA}
          ports:
            - containerPort: 3000
          env:
            - name: NODE_ENV
              valueFrom:
                configMapKeyRef:
                  name: hrms-config
                  key: NODE_ENV
            - name: DATABASE_URL
              valueFrom:
                secretKeyRef:
                  name: hrms-secrets
                  key: DATABASE_URL
            - name: REDIS_HOST
              valueFrom:
                configMapKeyRef:
                  name: hrms-config
                  key: REDIS_HOST
            - name: JWT_SECRET
              valueFrom:
                secretKeyRef:
                  name: hrms-secrets
                  key: JWT_SECRET
          resources:
            requests:
              memory: '512Mi'
              cpu: '500m'
            limits:
              memory: '1Gi'
              cpu: '1000m'
          livenessProbe:
            httpGet:
              path: /api/v1/health/live
              port: 3000
            initialDelaySeconds: 30
            periodSeconds: 10
          readinessProbe:
            httpGet:
              path: /api/v1/health/ready
              port: 3000
            initialDelaySeconds: 10
            periodSeconds: 5
---
apiVersion: v1
kind: Service
metadata:
  name: hrms-api-service
  namespace: hrms-production
spec:
  selector:
    app: hrms-api
  ports:
    - port: 80
      targetPort: 3000
  type: LoadBalancer
```

#### Ingress (with SSL)

```yaml
# infrastructure/kubernetes/ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: hrms-ingress
  namespace: hrms-production
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
    nginx.ingress.kubernetes.io/ssl-redirect: 'true'
spec:
  ingressClassName: nginx
  tls:
    - hosts:
        - api.hrms.com
        - app.hrms.com
      secretName: hrms-tls
  rules:
    - host: api.hrms.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: hrms-api-service
                port:
                  number: 80
    - host: app.hrms.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: hrms-web-service
                port:
                  number: 80
```

### Deploy to Kubernetes

```bash
# Apply manifests
kubectl apply -f infrastructure/kubernetes/namespace.yaml
kubectl apply -f infrastructure/kubernetes/configmap.yaml
kubectl apply -f infrastructure/kubernetes/external-secrets.yaml
kubectl apply -f infrastructure/kubernetes/secret-rotation-controller.yaml
# Self-hosted Postgres/Redis fallbacks are isolated under the non-production
# manifest path and must never be applied to production environments.
# kubectl apply -f infrastructure/kubernetes/non-production/postgres-statefulset.yaml
# kubectl apply -f infrastructure/kubernetes/non-production/redis-deployment.yaml
kubectl apply -f infrastructure/kubernetes/api-deployment.yaml
kubectl apply -f infrastructure/kubernetes/api-observability.yaml
kubectl apply -f infrastructure/kubernetes/ingress.yaml

# Wait for runtime secrets to materialize before rolling the API
kubectl wait --for=condition=Ready externalsecret/hrms-api-secrets-sync -n hrms-production --timeout=180s

# Verify the secret-driven restart controller is installed
kubectl get cronjob hrms-secret-rotation-rollout -n hrms-production

# Check deployment status
kubectl get pods -n hrms-production
kubectl get services -n hrms-production
kubectl get servicemonitors,prometheusrules -n hrms-production

# View logs
kubectl logs -f deployment/hrms-api -n hrms-production

# Scale deployment
kubectl scale deployment hrms-api --replicas=5 -n hrms-production
```

## Cloud Deployment

### AWS Deployment

#### Using ECS Fargate

```bash
# 1. Create ECR repositories
aws ecr create-repository --repository-name hrms-api
aws ecr create-repository --repository-name hrms-web

# 2. Build and push images
aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin 123456789.dkr.ecr.us-east-1.amazonaws.com

docker build -t hrms-api:${GIT_SHA} -f apps/api/Dockerfile .
docker tag hrms-api:${GIT_SHA} 123456789.dkr.ecr.us-east-1.amazonaws.com/hrms-api:${GIT_SHA}
docker push 123456789.dkr.ecr.us-east-1.amazonaws.com/hrms-api:${GIT_SHA}

# 3. Create ECS cluster
aws ecs create-cluster --cluster-name hrms-production

# 4. Create task definition (see infrastructure/aws/task-definition.json)
aws ecs register-task-definition --cli-input-json file://infrastructure/aws/task-definition.json

# 5. Create service
aws ecs create-service \
  --cluster hrms-production \
  --service-name hrms-api \
  --task-definition hrms-api:1 \
  --desired-count 3 \
  --launch-type FARGATE
```

#### Using Elastic Beanstalk

```bash
# Initialize Elastic Beanstalk
eb init -p docker hrms-api

# Create environment
eb create hrms-production

# Deploy
eb deploy
```

### GCP Deployment

#### Using Cloud Run

```bash
# 1. Build and push to Google Container Registry
gcloud builds submit --tag gcr.io/PROJECT_ID/hrms-api

# 2. Deploy to Cloud Run
gcloud run deploy hrms-api \
  --image gcr.io/PROJECT_ID/hrms-api \
  --platform managed \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars NODE_ENV=production
```

### Azure Deployment

#### Using Azure Container Instances

```bash
# 1. Create resource group
az group create --name hrms-rg --location eastus

# 2. Create container registry
az acr create --resource-group hrms-rg --name hrmsregistry --sku Basic

# 3. Build and push image
az acr build --registry hrmsregistry --image hrms-api:${GIT_SHA} .

# 4. Deploy container
az container create \
  --resource-group hrms-rg \
  --name hrms-api \
  --image hrmsregistry.azurecr.io/hrms-api:${GIT_SHA} \\
  --cpu 2 \
  --memory 4 \
  --ports 3000 \
  --environment-variables NODE_ENV=production
```

## SSL/TLS Configuration

### Using Let's Encrypt (Certbot)

```bash
# Install Certbot
sudo apt install certbot python3-certbot-nginx

# Obtain certificate
sudo certbot --nginx -d api.hrms.com -d app.hrms.com

# Auto-renewal (already configured)
sudo certbot renew --dry-run
```

### Nginx SSL Configuration

```nginx
# /etc/nginx/sites-available/hrms
server {
    listen 443 ssl http2;
    server_name api.hrms.com;

    ssl_certificate /etc/letsencrypt/live/api.hrms.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.hrms.com/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## Domain Configuration

### DNS Records

```
# A Records
api.hrms.com      A      123.456.789.0
app.hrms.com      A      123.456.789.0
hrms.com          A      123.456.789.0

# CNAME Records
www.hrms.com      CNAME  hrms.com
```

## Environment Variables

See [Environment Variables Reference](#environment-variables-reference) in the main documentation.

## Scaling Strategies

### Horizontal Pod Autoscaling (HPA)

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: hrms-api-hpa
  namespace: hrms-production
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: hrms-api
  minReplicas: 3
  maxReplicas: 10
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
    - type: Resource
      resource:
        name: memory
        target:
          type: Utilization
          averageUtilization: 80
```

### Database Scaling

```bash
# Create read replica
aws rds create-db-instance-read-replica \
  --db-instance-identifier hrms-db-replica-1 \
  --source-db-instance-identifier hrms-db-primary
```

## Backup and Restore

### Database Backup

```bash
# Automated daily backup script
#!/bin/bash
BACKUP_DIR=/var/backups/postgres
DATE=$(date +%Y%m%d_%H%M%S)
FILENAME="hrms_db_$DATE.sql.gz"

# Create backup
pg_dump -U hrms_user -h localhost hrms_db | gzip > $BACKUP_DIR/$FILENAME

# Upload to S3
aws s3 cp $BACKUP_DIR/$FILENAME s3://hrms-backups/database/

# Cleanup old backups (keep last 30 days)
find $BACKUP_DIR -name "*.sql.gz" -mtime +30 -delete
```

### Restore Database

```bash
# Download from S3
aws s3 cp s3://hrms-backups/database/hrms_db_20260222.sql.gz .

# Restore
gunzip hrms_db_20260222.sql.gz
psql -U hrms_user -h localhost hrms_db < hrms_db_20260222.sql
```

## Disaster Recovery

Disaster recovery objectives and procedures are maintained authoritatively in
[DISASTER_RECOVERY.md](./DISASTER_RECOVERY.md). The values below summarize that
document; if they ever diverge, `DISASTER_RECOVERY.md` is the source of truth.

### RTO & RPO Targets

- **RTO** (Recovery Time Objective): 2 hours
- **RPO** (Recovery Point Objective): 24 hours (bounded by the daily full backup and
  the pre-migration backup taken on every deploy)

A sub-24h RPO requires WAL archiving / point-in-time recovery on the managed
database; multi-region active replication is not part of the currently committed
infrastructure and must not be assumed.

### DR Plan

1. **Database**: restore the latest approved backup from off-site object storage; a
   pre-migration backup is taken on every deploy.
2. **Application**: redeploy the last known good API and web images.
3. **Backups**: daily full database backups with 30-day retention (see
   "Backup and Restore" above).
4. **Testing**: quarterly DR restore drills (see `DISASTER_RECOVERY.md`).

## Rolling Updates

### Zero-Downtime Deployment

```bash
# Kubernetes rolling update
kubectl set image deployment/hrms-api \
  api=your-registry/hrms-api:v2.0.0 \
  -n hrms-production

# Monitor rollout
kubectl rollout status deployment/hrms-api -n hrms-production

# Rollback if needed
kubectl rollout undo deployment/hrms-api -n hrms-production
```

### Blue-Green Deployment

```bash
# Deploy green environment
kubectl apply -f infrastructure/kubernetes/api-deployment-green.yaml

# Switch traffic
kubectl patch service hrms-api-service -p '{"spec":{"selector":{"version":"green"}}}'

# Cleanup blue environment after verification
kubectl delete -f infrastructure/kubernetes/api-deployment-blue.yaml
```

---

## Quick Reference

### Common Commands

```bash
# Local development
pnpm dev                 # Start all services
pnpm build              # Build for production
pnpm test               # Run tests

# Database
pnpm db:migrate         # Run migrations
pnpm db:seed            # Seed database
pnpm db:studio          # Open Prisma Studio

# Docker
docker-compose --env-file .env.local up -d    # Start services
docker-compose --env-file .env.local logs -f  # View logs
docker-compose --env-file .env.local down     # Stop services

# Kubernetes
kubectl get pods        # List pods
kubectl logs -f POD     # View logs
kubectl describe pod    # Pod details
kubectl exec -it POD    # Shell into pod
```

### Support

For deployment issues, contact:

- Email: devops@hrms.com
- Slack: #hrms-deployments
- On-call: PagerDuty
