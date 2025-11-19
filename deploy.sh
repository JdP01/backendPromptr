#!/bin/bash

# Colors for output
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${YELLOW}Starting deployment process...${NC}\n"

# Step 1: Git pull
echo -e "${YELLOW}[1/4] Pulling latest changes from git...${NC}"
if git pull; then
    echo -e "${GREEN}✓ Git pull successful${NC}\n"
else
    echo -e "${RED}✗ Git pull failed${NC}"
    exit 1
fi

# Step 2: Build
echo -e "${YELLOW}[2/4] Building project...${NC}"
if npm run build; then
    echo -e "${GREEN}✓ Build completed successfully${NC}\n"
else
    echo -e "${RED}✗ Build failed${NC}"
    exit 1
fi

# Step 3: Delete existing PM2 process
echo -e "${YELLOW}[3/4] Deleting existing PM2 process...${NC}"
pm2 delete promptrlabs-backend 2>/dev/null
if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Existing process deleted${NC}\n"
else
    echo -e "${YELLOW}⚠ No existing process found (this is okay)${NC}\n"
fi

# Step 4: Start new PM2 process
echo -e "${YELLOW}[4/4] Starting new PM2 process...${NC}"
if pm2 start dist/server.js --name promptrlabs-backend --update-env; then
    echo -e "${GREEN}✓ PM2 process started successfully${NC}\n"
    pm2 status
    echo -e "\n${GREEN}🎉 Deployment completed successfully!${NC}"
else
    echo -e "${RED}✗ Failed to start PM2 process${NC}"
    exit 1
fi
