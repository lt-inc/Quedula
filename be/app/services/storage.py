import io
import logging
from datetime import timedelta

from minio import Minio
from minio.error import S3Error

from app.config import settings

logger = logging.getLogger(__name__)


def _get_client() -> Minio:
    return Minio(
        settings.s3_endpoint,
        access_key=settings.s3_access_key,
        secret_key=settings.s3_secret_key,
        secure=False,
    )


def _ensure_bucket(client: Minio, bucket: str) -> None:
    if not client.bucket_exists(bucket):
        client.make_bucket(bucket)
        logger.info("Created bucket: %s", bucket)


def upload_video(file_bytes: bytes, object_key: str, content_type: str = "video/mp4") -> str:
    """Upload video bytes to MinIO. Returns the object key."""
    client = _get_client()
    _ensure_bucket(client, settings.s3_bucket)

    data = io.BytesIO(file_bytes)
    client.put_object(
        bucket_name=settings.s3_bucket,
        object_name=object_key,
        data=data,
        length=len(file_bytes),
        content_type=content_type,
    )
    logger.info("Uploaded %s (%d bytes) to bucket %s", object_key, len(file_bytes), settings.s3_bucket)
    return object_key


def download_video(object_key: str) -> bytes:
    """Download object from MinIO and return as bytes."""
    client = _get_client()
    response = None
    try:
        response = client.get_object(settings.s3_bucket, object_key)
        data = response.read()
        logger.info("Downloaded %s (%d bytes) from bucket %s", object_key, len(data), settings.s3_bucket)
        return data
    finally:
        if response:
            response.close()
            response.release_conn()


def get_presigned_url(object_key: str, expires: timedelta = timedelta(hours=1)) -> str:
    """Generate a presigned GET URL for an object in MinIO."""
    client = _get_client()
    url = client.presigned_get_object(
        bucket_name=settings.s3_bucket,
        object_name=object_key,
        expires=expires,
    )
    logger.debug("Generated presigned URL for %s (expires in %s)", object_key, expires)
    return url


def get_object_stream(object_key: str):
    """Get a streaming response object from MinIO."""
    client = _get_client()
    response = client.get_object(settings.s3_bucket, object_key)
    return response


def get_object_range(object_key: str, offset: int, length: int):
    """Get a range of bytes from a MinIO object."""
    client = _get_client()
    response = client.get_object(
        settings.s3_bucket,
        object_key,
        offset=offset,
        length=length,
    )
    return response


def delete_object(object_key: str) -> None:
    """Delete an object from MinIO."""
    client = _get_client()
    try:
        client.remove_object(settings.s3_bucket, object_key)
        logger.info("Deleted %s from bucket %s", object_key, settings.s3_bucket)
    except S3Error as e:
        logger.warning("Failed to delete %s: %s", object_key, e)
        raise
