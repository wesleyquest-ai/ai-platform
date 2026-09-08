# Prefect Worker 장애 대응

1. `kubectl get pods -n ai-platform -l app.kubernetes.io/instance=prefect-worker-cpu-default`
2. `kubectl logs`로 API 연결과 RBAC 오류를 확인합니다.
3. `kubectl auth can-i create jobs --as system:serviceaccount:ai-platform:prefect-worker-cpu-default -n ai-jobs`를 확인합니다.
4. Prefect UI에서 `kubernetes-default` work pool이 online인지 확인합니다.
5. 실패 Job과 Pod event를 확인합니다.

반복 장애 전에 worker와 workflow 이미지 버전, Prefect server/worker 버전 일치 여부를 확인합니다.

