#!/bin/bash

# Deployment script for Google Cloud Functions with Cloud Scheduler

# Configuration
FUNCTION_NAME="activeMonitoring"
REGION="us-central1"
RUNTIME="nodejs18"
SCHEDULE="*/15 * * * *"  # Every 15 minutes
PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-your-project-id}"

# Check required environment variables
if [ -z "$SLACK_WEBHOOK_URL" ]; then
  echo "Error: SLACK_WEBHOOK_URL environment variable is not set"
  exit 1
fi

SMOKE_TEST_API_URL="${SMOKE_TEST_API_URL:-https://lqnc85.lleverage.run/li8yb6pr}"

echo "Deploying Cloud Function: $FUNCTION_NAME"
echo "Region: $REGION"
echo "Schedule: Every 15 minutes"

# Deploy the Cloud Function (Gen 2)
gcloud functions deploy $FUNCTION_NAME \
  --gen2 \
  --runtime=$RUNTIME \
  --region=$REGION \
  --source=. \
  --entry-point=activeMonitoring \
  --trigger-http \
  --allow-unauthenticated \
  --timeout=540s \
  --memory=256MB \
  --set-env-vars="SMOKE_TEST_API_URL=$SMOKE_TEST_API_URL,SLACK_WEBHOOK_URL=$SLACK_WEBHOOK_URL" \
  --max-instances=1

if [ $? -ne 0 ]; then
  echo "Error: Failed to deploy Cloud Function"
  exit 1
fi

# Get the function URL
FUNCTION_URL=$(gcloud functions describe $FUNCTION_NAME --gen2 --region=$REGION --format="value(serviceConfig.uri)")

echo "Function deployed successfully!"
echo "Function URL: $FUNCTION_URL"

# Create or update Cloud Scheduler job
JOB_NAME="active-monitoring-scheduler"

echo "Creating Cloud Scheduler job: $JOB_NAME"

gcloud scheduler jobs create http $JOB_NAME \
  --location=$REGION \
  --schedule="$SCHEDULE" \
  --uri="$FUNCTION_URL" \
  --http-method=POST \
  --time-zone="UTC" \
  --description="Runs Lleverage platform active monitoring every 15 minutes" \
  || gcloud scheduler jobs update http $JOB_NAME \
  --location=$REGION \
  --schedule="$SCHEDULE" \
  --uri="$FUNCTION_URL" \
  --http-method=POST

if [ $? -eq 0 ]; then
  echo "Cloud Scheduler job created/updated successfully!"
  echo "Active monitoring will run every 15 minutes."
else
  echo "Warning: Failed to create/update Cloud Scheduler job"
  echo "You may need to create it manually in the Cloud Console"
fi



