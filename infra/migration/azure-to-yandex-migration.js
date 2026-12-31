#!/usr/bin/env node

/**
 * Azure Blob Storage to Yandex Cloud Object Storage Migration Script
 *
 * This script migrates images from Azure Blob Storage to Yandex Cloud Object Storage
 * while preserving the exact folder structure.
 */

const { BlobServiceClient } = require('@azure/storage-blob');
const { S3Client, HeadObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { Readable } = require('stream');

// Configuration from environment variables or command-line arguments
const config = {
  // Azure Configuration
  azureConnectionString: process.env.AZURE_STORAGE_CONNECTION_STRING,
  azureContainerName: process.env.AZURE_CONTAINER_NAME || process.argv[2],

  // Yandex Cloud Configuration
  yandexAccessKeyId: process.env.YANDEX_ACCESS_KEY_ID,
  yandexSecretAccessKey: process.env.YANDEX_SECRET_ACCESS_KEY,
  yandexBucketName: process.env.YANDEX_BUCKET_NAME || process.argv[3],
  yandexEndpoint: process.env.YANDEX_ENDPOINT || 'https://storage.yandexcloud.net',
  yandexRegion: process.env.YANDEX_REGION || 'ru-central1',
};

// Migration statistics
const stats = {
  total: 0,
  skipped: 0,
  migrated: 0,
  failed: 0,
  errors: [],
};

/**
 * Validate configuration
 */
function validateConfig() {
  const errors = [];

  if (!config.azureConnectionString) {
    errors.push('AZURE_STORAGE_CONNECTION_STRING environment variable is required');
  }

  if (!config.azureContainerName) {
    errors.push('Azure container name is required (AZURE_CONTAINER_NAME env var or first argument)');
  }

  if (!config.yandexAccessKeyId) {
    errors.push('YANDEX_ACCESS_KEY_ID environment variable is required');
  }

  if (!config.yandexSecretAccessKey) {
    errors.push('YANDEX_SECRET_ACCESS_KEY environment variable is required');
  }

  if (!config.yandexBucketName) {
    errors.push('Yandex bucket name is required (YANDEX_BUCKET_NAME env var or second argument)');
  }

  if (errors.length > 0) {
    console.error('Configuration errors:');
    errors.forEach(err => console.error(`  - ${err}`));
    console.error('\nUsage:');
    console.error('  node azure-to-yandex-migration.js [azure-container] [yandex-bucket]');
    console.error('  OR set environment variables (see .env.example)');
    process.exit(1);
  }
}

/**
 * Initialize Azure Blob Service Client
 */
function getAzureBlobServiceClient() {
  return BlobServiceClient.fromConnectionString(config.azureConnectionString);
}

/**
 * Initialize Yandex Cloud S3 Client
 */
function getYandexS3Client() {
  return new S3Client({
    region: config.yandexRegion,
    endpoint: config.yandexEndpoint,
    credentials: {
      accessKeyId: config.yandexAccessKeyId,
      secretAccessKey: config.yandexSecretAccessKey,
    },
  });
}

/**
 * Check if a blob exists in Yandex Cloud
 */
async function blobExistsInYandex(s3Client, blobName) {
  try {
    await s3Client.send(new HeadObjectCommand({
      Bucket: config.yandexBucketName,
      Key: blobName,
    }));
    return true;
  } catch (error) {
    if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
      return false;
    }
    throw error;
  }
}

/**
 * Convert Azure blob stream to buffer
 */
async function streamToBuffer(readableStream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    readableStream.on('data', (data) => {
      chunks.push(data instanceof Buffer ? data : Buffer.from(data));
    });
    readableStream.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    readableStream.on('error', reject);
  });
}

/**
 * Migrate a single blob from Azure to Yandex Cloud
 */
async function migrateBlob(azureContainerClient, s3Client, blobName, blobProperties) {
  try {
    // Check if blob already exists in Yandex Cloud
    const exists = await blobExistsInYandex(s3Client, blobName);
    if (exists) {
      console.log(`  ⏭️  Skipped (already exists): ${blobName}`);
      stats.skipped++;
      return;
    }

    // Download from Azure
    const blobClient = azureContainerClient.getBlobClient(blobName);
    const downloadResponse = await blobClient.download(0);
    const blobBuffer = await streamToBuffer(downloadResponse.readableStreamBody);

    // Upload to Yandex Cloud
    await s3Client.send(new PutObjectCommand({
      Bucket: config.yandexBucketName,
      Key: blobName,
      Body: blobBuffer,
      ContentType: blobProperties.contentType || 'application/octet-stream',
      ContentLength: blobBuffer.length,
    }));

    console.log(`  ✅ Migrated: ${blobName} (${formatBytes(blobBuffer.length)})`);
    stats.migrated++;

  } catch (error) {
    console.error(`  ❌ Failed: ${blobName} - ${error.message}`);
    stats.failed++;
    stats.errors.push({ blob: blobName, error: error.message });
  }
}

/**
 * Format bytes to human-readable format
 */
function formatBytes(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
}

/**
 * Main migration function
 */
async function migrate() {
  console.log('🚀 Starting Azure to Yandex Cloud migration...\n');
  console.log('Configuration:');
  console.log(`  Azure Container: ${config.azureContainerName}`);
  console.log(`  Yandex Bucket: ${config.yandexBucketName}`);
  console.log(`  Yandex Region: ${config.yandexRegion}`);
  console.log(`  Yandex Endpoint: ${config.yandexEndpoint}\n`);

  const startTime = Date.now();

  try {
    // Initialize clients
    const azureBlobServiceClient = getAzureBlobServiceClient();
    const azureContainerClient = azureBlobServiceClient.getContainerClient(config.azureContainerName);
    const yandexS3Client = getYandexS3Client();

    // Verify Azure container exists
    const containerExists = await azureContainerClient.exists();
    if (!containerExists) {
      console.error(`❌ Azure container '${config.azureContainerName}' does not exist`);
      process.exit(1);
    }

    console.log('📋 Listing blobs from Azure...\n');

    // List all blobs in the Azure container
    const blobs = [];
    for await (const blob of azureContainerClient.listBlobsFlat()) {
      blobs.push(blob);
    }

    stats.total = blobs.length;
    console.log(`Found ${stats.total} blobs to process\n`);

    if (stats.total === 0) {
      console.log('⚠️  No blobs found in the container');
      return;
    }

    console.log('🔄 Starting migration...\n');

    // Process each blob
    for (let i = 0; i < blobs.length; i++) {
      const blob = blobs[i];
      console.log(`[${i + 1}/${stats.total}]`);
      await migrateBlob(azureContainerClient, yandexS3Client, blob.name, blob.properties);
    }

  } catch (error) {
    console.error(`\n❌ Migration failed: ${error.message}`);
    console.error(error.stack);
    process.exit(1);
  }

  // Print summary
  const duration = ((Date.now() - startTime) / 1000).toFixed(2);

  console.log('\n' + '='.repeat(60));
  console.log('📊 MIGRATION SUMMARY');
  console.log('='.repeat(60));
  console.log(`Total blobs:      ${stats.total}`);
  console.log(`✅ Migrated:      ${stats.migrated}`);
  console.log(`⏭️  Skipped:       ${stats.skipped}`);
  console.log(`❌ Failed:        ${stats.failed}`);
  console.log(`⏱️  Duration:      ${duration}s`);
  console.log('='.repeat(60));

  if (stats.errors.length > 0) {
    console.log('\n❌ Errors encountered:');
    stats.errors.forEach((err, idx) => {
      console.log(`  ${idx + 1}. ${err.blob}: ${err.error}`);
    });
  }

  if (stats.failed > 0) {
    console.log('\n⚠️  Migration completed with errors');
    process.exit(1);
  } else {
    console.log('\n✅ Migration completed successfully!');
  }
}

// Run the migration
validateConfig();
migrate().catch(error => {
  console.error('Unhandled error:', error);
  process.exit(1);
});
