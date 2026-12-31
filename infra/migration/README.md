# Azure to Yandex Cloud Migration Script

This script migrates images from Azure Blob Storage to Yandex Cloud Object Storage while preserving the exact folder structure.

## Features

- ✅ Preserves exact folder/file structure
- ✅ Skips files that already exist in Yandex Cloud
- ✅ Progress logging for each file
- ✅ Error handling with detailed summary report
- ✅ Continues on errors (doesn't stop the entire migration)
- ✅ Copy operation (keeps files in Azure)

## Prerequisites

- Node.js 20.6 or later (the scripts are started with `--env-file`)
- Azure Blob Storage account with connection string
- Yandex Cloud Object Storage bucket with access credentials

## Installation

```bash
cd infra/migration
npm install
```

## Configuration

### Option 1: Environment Variables

Create a `.env` file (see `.env.example`) or export the following environment variables:

```bash
# Azure Configuration
export AZURE_STORAGE_CONNECTION_STRING="DefaultEndpointsProtocol=https;AccountName=...;AccountKey=...;EndpointSuffix=core.windows.net"
export AZURE_CONTAINER_NAME="your-container-name"

# Yandex Cloud Configuration
export YANDEX_ACCESS_KEY_ID="your-yandex-access-key-id"
export YANDEX_SECRET_ACCESS_KEY="your-yandex-secret-access-key"
export YANDEX_BUCKET_NAME="your-yandex-bucket-name"

# Optional: Yandex Cloud Settings (defaults shown)
export YANDEX_REGION="ru-central1"
export YANDEX_ENDPOINT="https://storage.yandexcloud.net"
```

### Option 2: Command-line Arguments

```bash
node azure-to-yandex-migration.js <azure-container-name> <yandex-bucket-name>
```

Note: You still need to set the credential environment variables (`AZURE_STORAGE_CONNECTION_STRING`, `YANDEX_ACCESS_KEY_ID`, `YANDEX_SECRET_ACCESS_KEY`).

## Usage

### Using environment variables:

```bash
# Set environment variables
export AZURE_STORAGE_CONNECTION_STRING="..."
export AZURE_CONTAINER_NAME="images"
export YANDEX_ACCESS_KEY_ID="..."
export YANDEX_SECRET_ACCESS_KEY="..."
export YANDEX_BUCKET_NAME="images-backup"

# Run migration
node azure-to-yandex-migration.js
```

### Using command-line arguments:

```bash
# Set credentials
export AZURE_STORAGE_CONNECTION_STRING="..."
export YANDEX_ACCESS_KEY_ID="..."
export YANDEX_SECRET_ACCESS_KEY="..."

# Run migration with container/bucket names as arguments
node azure-to-yandex-migration.js images images-backup
```

### Using .env file:

```bash
# Copy example and edit with your values
cp .env.example .env
nano .env

# Run migration
npm run migrate
```

## How it Works

1. **Connects** to Azure Blob Storage and Yandex Cloud Object Storage
2. **Lists** all blobs in the specified Azure container
3. **For each blob:**
   - Checks if it already exists in Yandex Cloud
   - If exists: skips the file
   - If not exists: downloads from Azure and uploads to Yandex Cloud
   - Preserves the exact path/structure
4. **Reports** a summary with statistics (migrated, skipped, failed)

## Output Example

```
🚀 Starting Azure to Yandex Cloud migration...

Configuration:
  Azure Container: images
  Yandex Bucket: images-backup
  Yandex Region: ru-central1
  Yandex Endpoint: https://storage.yandexcloud.net

📋 Listing blobs from Azure...

Found 150 blobs to process

🔄 Starting migration...

[1/150]
  ✅ Migrated: user-123/profile/full (2.3 MB)
[2/150]
  ✅ Migrated: user-123/profile/large (512 KB)
[3/150]
  ✅ Migrated: user-123/profile/small (128 KB)
[4/150]
  ⏭️  Skipped (already exists): user-456/avatar/full
...

============================================================
📊 MIGRATION SUMMARY
============================================================
Total blobs:      150
✅ Migrated:      145
⏭️  Skipped:       5
❌ Failed:        0
⏱️  Duration:      45.23s
============================================================

✅ Migration completed successfully!
```

## Error Handling

- The script continues processing even if individual files fail
- Failed files are logged with error messages
- A summary of all errors is shown at the end
- Exit code 1 if any failures occurred, 0 if all successful

## Notes

- This is a **copy** operation - files remain in Azure after migration
- Files are skipped if they already exist in Yandex Cloud (based on object key)
- The script preserves the exact blob names/paths from Azure
- Content-Type metadata is preserved during migration

## Getting Azure Connection String

1. Go to Azure Portal
2. Navigate to your Storage Account
3. Go to "Access keys" under "Security + networking"
4. Copy the "Connection string"

## Getting Yandex Cloud Credentials

1. Go to Yandex Cloud Console
2. Navigate to "Service accounts"
3. Create a service account or select existing one
4. Create a static access key
5. Copy the "Access Key ID" and "Secret Access Key"

## Troubleshooting

### "Configuration errors"
- Ensure all required environment variables are set
- Check that connection strings and credentials are correct

### "Azure container does not exist"
- Verify the container name is correct
- Ensure your Azure credentials have access to the container

### "403 Forbidden" on Yandex Cloud
- Verify your access key ID and secret access key
- Ensure the service account has write permissions on the bucket
- Check that the bucket name is correct

### "Network errors"
- Check your internet connection
- Verify firewall settings
- Ensure Azure and Yandex Cloud endpoints are accessible

---

# Airtable to Postgres Migration Script

This script migrates core data from Airtable to Postgres using Airtable API. The target schema comes
from [`api/migrations`](../../api/migrations). Install the dependencies in `infra/migration` first, as above.

## Usage

### Dry-run (default)

```bash
node --env-file=.env airtable-to-postgres-migration.js
```

### Apply

```bash
node --env-file=.env airtable-to-postgres-migration.js --apply
```

## Environment Variables

- `AIRTABLE_API_KEY`
- `AIRTABLE_BASE_ID`
- `DB_CONNECTION_STRING` (required only when using `--apply`)

## Notes

- Dry-run fetches from Airtable and prints counts; no DB writes are performed.
- Fetched data is cached in `.migration-cache/`, and `--from-cache` reuses it. The folder is gitignored
  because it contains personal data: never commit it, and delete it when you're done.
- The script reports duplicate active mentor emails (these would violate the DB unique index).
