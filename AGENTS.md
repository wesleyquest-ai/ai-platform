# Repository instructions

- Respect the boundaries between `services`, `workflows`, `packages`, `deploy`, `infrastructure`, and `ops`.
- Do not commit credentials, tokens, kubeconfig files, or decrypted secrets.
- Add or update tests whenever behavior changes.
- Do not add a dependency without a concrete use case and a short justification in the change description.
- Keep deployment configuration environment-neutral; put environment differences under `deploy/environments`.
- Do not manually edit generated code. Run the owning generator instead.
- Preserve unrelated user changes and do not perform destructive Git operations.

