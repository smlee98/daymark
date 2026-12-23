"""경량 인메모리 레이트리밋 (IP 단위, 단일 프로세스 기준 defense-in-depth).

자격증명 무차별 대입은 사용자 단위 실패 잠금(identity)이 1차 방어, 본 모듈은 요청 폭주 완화용.
"""

import time
from collections import OrderedDict

from fastapi import HTTPException, Request

_MAX_BUCKETS = 8192


def client_ip(request: Request) -> str:
    # Uvicorn resolves forwarded addresses only for trusted proxies.
    return request.client.host if request.client else "unknown"


def rate_limit(max_calls: int, window: float):
    hits: OrderedDict[str, list[float]] = OrderedDict()

    async def dep(request: Request) -> None:
        key = f"{client_ip(request)}:{request.url.path}"
        now = time.monotonic()
        cutoff = now - window
        while hits and next(iter(hits.values()))[-1] < cutoff:
            hits.popitem(last=False)
        if key not in hits and len(hits) >= _MAX_BUCKETS:
            hits.popitem(last=False)
        bucket = hits.setdefault(key, [])
        while bucket and bucket[0] < cutoff:
            bucket.pop(0)
        if len(bucket) >= max_calls:
            raise HTTPException(status_code=429, detail="요청이 너무 많습니다. 잠시 후 다시 시도하세요")
        bucket.append(now)
        hits.move_to_end(key)

    return dep
