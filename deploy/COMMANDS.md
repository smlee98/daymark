# 이미지 전송 및 실행 명령

아래는 Windows PowerShell에서 빌드한 묶음을 SSH로 옮기고, 대상 서버에서 Bash로 기동하는 예시입니다. 전체 절차는 [배포 안내](README.md)를 따릅니다.

## 빌드 머신: 반입할 파일만 전송

`deploy-user@work.example.invalid`를 실제 계정과 주소로 바꿉니다. 신규 설치 기준 예시입니다. 기존 설치에 반영할 파일은 먼저 운영 폴더와 분리된 반입 위치로 보내고, [백업 및 복원 확인](../guide/05-deploy.md#업데이트-전-백업과-격리-복원) 후 반영합니다.

```powershell
.\deploy\build-save.ps1
ssh deploy-user@work.example.invalid "mkdir -p ~/work-manager/deploy/images"
scp deploy/init_env.py deploy/.env.prod.example deploy/load-run.sh deploy/docker-compose.prod.yml deploy-user@work.example.invalid:~/work-manager/deploy/
scp deploy/images/backend.tar.gz deploy/images/frontend.tar.gz deploy/images/postgres.tar.gz deploy/images/SHA256SUMS deploy-user@work.example.invalid:~/work-manager/deploy/images/
```

빌드나 전송 오류가 나면 후속 명령을 중단합니다. 실제 `.env`는 전송 목록에 넣지 마세요.

## 대상 서버: 확인하고 기동

```bash
cd ~/work-manager/deploy
bash load-run.sh --check
```

검사 전 [설치별 환경 파일](README.md#3-신규-설정-파일-확인-기동)을 준비합니다. 검사가 통과하고 기존 설치의 복구 준비까지 끝났으면 `bash load-run.sh`를 실행합니다. Podman을 쓸 경우 두 명령 모두 앞에 `ENGINE=podman`을 붙입니다.

```bash
docker compose -f docker-compose.prod.yml ps
curl -fsS http://127.0.0.1:14800/health
```

서버 포트를 바꿨으면 실제 API 포트를 사용합니다. 운영 상태 확인은 기동 시 출력한 Compose 명령으로 실행합니다. 예: `docker compose -f docker-compose.prod.yml logs --tail 100 backend`. 로그를 증거로 남길 때 비밀값과 사용자 정보를 제외합니다. MCP 연결은 [연동 안내](../guide/02-mcp-connect.md)를 따릅니다.
