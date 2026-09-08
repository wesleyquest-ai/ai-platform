import os
from datetime import UTC, datetime

import boto3
from prefect import flow, task


@task(retries=3, retry_delay_seconds=10)
def write_ingestion_marker(bucket: str, key: str) -> str:
    client = boto3.client(
        "s3",
        endpoint_url=os.environ["S3_ENDPOINT_URL"],
        aws_access_key_id=os.environ["AWS_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["AWS_SECRET_ACCESS_KEY"],
    )
    body = f"ingested_at={datetime.now(UTC).isoformat()}\n".encode()
    client.put_object(Bucket=bucket, Key=key, Body=body, ContentType="text/plain")
    return f"s3://{bucket}/{key}"


@flow(name="data-ingestion")
def data_ingestion(bucket: str = "datasets", key: str = "markers/latest.txt") -> str:
    return write_ingestion_marker(bucket, key)


if __name__ == "__main__":
    data_ingestion()

