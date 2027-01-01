import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { StorageService } from "./storage.service.js";

describe("StorageService (S3/MinIO)", () => {
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    S3_ACCESS_KEY: process.env.S3_ACCESS_KEY,
    S3_SECRET_KEY: process.env.S3_SECRET_KEY,
  };

  beforeEach(() => {
    StorageService.resetInstance();
  });

  afterEach(() => {
    if (originalEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalEnv.NODE_ENV;
    if (originalEnv.S3_ACCESS_KEY === undefined)
      delete process.env.S3_ACCESS_KEY;
    else process.env.S3_ACCESS_KEY = originalEnv.S3_ACCESS_KEY;
    if (originalEnv.S3_SECRET_KEY === undefined)
      delete process.env.S3_SECRET_KEY;
    else process.env.S3_SECRET_KEY = originalEnv.S3_SECRET_KEY;
  });

  it("should initialize as a singleton with custom configuration", () => {
    const service1 = StorageService.getInstance({
      bucket: "test-bucket",
      endpoint: "http://localhost:9000",
      region: "eu-west-1",
    });

    const service2 = StorageService.getInstance();

    expect(service1).toBe(service2);
    expect(service1.getBucketName()).toBe("test-bucket");
  });

  it("should generate a presigned PUT upload URL containing bucket, key, and auth query params", async () => {
    const service = StorageService.getInstance({
      bucket: "custom-documents",
      endpoint: "http://127.0.0.1:9000",
      accessKeyId: "testaccess",
      secretAccessKey: "testsecret",
    });

    const url = await service.getPresignedUploadUrl(
      "documents/HBL/sample-001.pdf",
      "application/pdf",
      600,
    );

    expect(url).toBeDefined();
    expect(url).toContain(
      "http://127.0.0.1:9000/custom-documents/documents/HBL/sample-001.pdf",
    );
    expect(url).toContain("X-Amz-Algorithm=AWS4-HMAC-SHA256");
    expect(url).toContain("X-Amz-Credential=testaccess");
    expect(url).toContain("X-Amz-Expires=600");
  });

  it("should generate a presigned GET download URL", async () => {
    const service = StorageService.getInstance({
      bucket: "custom-documents",
      endpoint: "http://127.0.0.1:9000",
      accessKeyId: "testaccess",
      secretAccessKey: "testsecret",
    });

    const url = await service.getPresignedDownloadUrl(
      "documents/HBL/sample-001.pdf",
      300,
    );

    expect(url).toBeDefined();
    expect(url).toContain(
      "http://127.0.0.1:9000/custom-documents/documents/HBL/sample-001.pdf",
    );
    expect(url).toContain("X-Amz-Expires=300");
  });

  it("should allow initialization in production without S3 creds and fail closed only on use", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.S3_ACCESS_KEY;
    delete process.env.S3_SECRET_KEY;

    const service = StorageService.getInstance({
      bucket: "prod-documents",
      endpoint: "https://s3.example.com",
    });

    expect(service.getBucketName()).toBe("prod-documents");
    expect(await service.isHealthy()).toBe(false);
    expect(() => service.getS3Client()).toThrow(
      "S3_ACCESS_KEY and S3_SECRET_KEY must be configured in production.",
    );
    await expect(
      service.getPresignedUploadUrl(
        "documents/HBL/prod-001.pdf",
        "application/pdf",
      ),
    ).rejects.toThrow(
      "S3_ACCESS_KEY and S3_SECRET_KEY must be configured in production.",
    );
  });

  it("should succeed in production when S3 credentials are configured", async () => {
    process.env.NODE_ENV = "production";
    process.env.S3_ACCESS_KEY = "prod-access-key";
    process.env.S3_SECRET_KEY = "prod-secret-key";

    const service = StorageService.getInstance({
      bucket: "prod-documents",
      endpoint: "https://s3.example.com",
    });

    const url = await service.getPresignedUploadUrl(
      "documents/HBL/prod-002.pdf",
      "application/pdf",
      300,
    );
    expect(url).toContain("X-Amz-Credential=prod-access-key");
  });
});
