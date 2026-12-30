# Release, Docker Hub e deploy

## Repositórios de imagem

Cada release publica a mesma imagem multi-arquitetura em:

- `docker.io/lrqnet/netkeep`;
- `ghcr.io/lrqnet/netkeep`;
- `docker.io/lrqnet/netkeep-oxidized`;
- `ghcr.io/lrqnet/netkeep-oxidized`;
- `docker.io/lrqnet/netkeep-updater`;
- `ghcr.io/lrqnet/netkeep-updater`.

O Compose anexado à release usa Docker Hub por padrão e fixa os digests exatos
das três imagens. O GHCR permanece como espelho. Todas suportam `linux/amd64` e
`linux/arm64`, incluem SBOM e provenance e são assinadas com Cosign.

## Preparar o Docker Hub

1. Crie os repositórios públicos `lrqnet/netkeep`,
   `lrqnet/netkeep-oxidized` e `lrqnet/netkeep-updater` no Docker Hub.
2. Em **Account settings > Personal access tokens**, crie um token com
   permissão de leitura e escrita. Não use a senha da conta.
3. No GitHub, abra **Settings > Secrets and variables > Actions**.
4. Crie os secrets:

    - `DOCKERHUB_USERNAME`: usuário ou conta de automação com acesso ao
      repositório;
    - `DOCKERHUB_TOKEN`: token criado no Docker Hub.

O token fica somente no cofre de secrets do GitHub e não deve ser salvo em
`.env`, workflow, issue, log ou documentação.

## Política de cada versão

Defina a versão do painel e do updater no Compose e em
`.github/release-policy.json`. A revisão do motor vem de
`docker/oxidized/version.txt` e deve coincidir com as duas referências do
Compose. Use uma revisão inédita para cada publicação.

A transição da v1.0.13 para a v1.1.0 exige uma etapa no host. O updater
anterior aceita apenas a imagem antiga do PostgreSQL e desconhece os novos
workers. O administrador pode preparar o agente para concluir a atualização
pelo painel ou executar toda a migração pelo terminal. A estimativa de 900
segundos serve para planejar a janela de manutenção. Meça o tempo com dados
representativos antes de agendar o serviço.

- `requires_host_steps: true` bloqueia a instalação pelo painel. Nessa condição,
  `automatic_eligible` e `rollback_safe` precisam ser falsos.
- Para qualquer publicação, inclusive a manual, informe a última estável testada
  em `validated_source_version`, a origem mínima, as versões principais
  suportadas e o SHA-256 de `docs/release-validation/v<VERSÃO>.md` no campo
  `validation_report_sha256`. Registre plataforma, versões e digests,
  migrações, testes, tempo medido e procedimento de recuperação. O preflight
  verifica o hash e o título `## vORIGEM → vDESTINO`. O workflow consulta
  a última estável antes de publicar. Revise também os resultados do ensaio.
- Marque `rollback_safe` somente após executar uma falha controlada depois das
  migrações e confirmar que a versão anterior continua lendo e gravando os
  dados. Verifique também a recuperação de um backup independente, inclusive
  configurações coletadas e histórico Git. Se uma etapa exigir intervenção,
  mantenha a atualização pelo host.
- `automatic_eligible` exige rollback seguro e uma única versão principal,
  igual à do destino. A decisão do administrador continua obrigatória.

Valide a política no checkout da versão antes de criar a tag.

```bash
sh scripts/test-release-policy.sh
sh scripts/test-release-preflight.sh
bash scripts/test-release-manifest.sh --cosign
bash scripts/test-prepared-release.sh
bash scripts/test-prepare-panel-update.sh
sh scripts/release-policy.sh 1.3.0
```

## Preparação assistida da v1.0.13

Mantenha `requires_host_steps: true` no manifesto público da v1.1.0. O
administrador deve verificar com Cosign o script `prepare-panel-update.sh`
e seu bundle `prepare-panel-update.sigstore.json` antes da execução. O
[guia de atualização](UPGRADE.md) contém os comandos para conferir a
identidade do workflow, validar o backup e escolher entre a preparação
assistida e a migração manual.

Para essa transição, confira os seguintes artefatos da release.

- `update-manifest.json` e `update-manifest.sigstore.json` mantêm a política
  pública usada na instalação e na atualização pelo terminal.
- `prepared-manifest.json` e `prepared-manifest.sigstore.json` autorizam o
  início manual pelo painel após a preparação. Apenas `requires_host_steps`
  muda para `false`. Os dois manifestos vinculam o mesmo Compose às mesmas
  imagens, com `automatic_eligible` e `rollback_safe` desativados.
- `prepared-releases.json` contém uma única release, v1.1.0. Os nomes que
  o painel v1.0.13 procura apontam para o Compose e para o manifesto e bundle
  preparados. O script verifica URLs, tamanhos e hashes antes da consulta.
- `prepare-panel-update.sh` e `prepare-panel-update.sigstore.json` permitem
  trocar apenas o updater pelo digest conferido no manifesto. A assinatura do
  script e as dos manifestos devem usar a identidade
  `https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v1.1.0`
  e o emissor `https://token.actions.githubusercontent.com`.

Os testes simulados exercitam os contratos de preparação. Antes de considerar
validada a migração assistida, ensaie os artefatos assinados em uma instalação
descartável v1.0.13. Confirme que a preparação preserva app, Compose e
`.env`, que a consulta pública volta a bloquear o botão e que repetir o
preparador permite iniciar a operação como proprietário. Verifique a criação
do snapshot, os novos workers, a versão final e a substituição do agente.
Registre também o resultado de uma falha controlada e de uma restauração
com a cópia externa.

### Ensaio local pelo painel

Veja os resultados das migrações assinadas da [v1.0.13 para a v1.1.0](release-validation/v1.1.0-signed.md)
da [v1.1.0 para a v1.2.0](release-validation/v1.2.0-signed.md)
e da [v1.2.0 para a v1.3.0](release-validation/v1.3.0-signed.md).

Com o destino já publicado como última estável, use o checkout da tag,
as dependências de desenvolvimento do projeto e Chromium do Playwright.
O diretório de origem contém os três artefatos assinados da versão anterior.
O ensaio baixa o destino e cria uma instalação exclusiva com o Compose
oficial. Execute em Docker local descartável com acesso aos registros e ao
GitHub. O updater oficial tem acesso ao socket Docker.

```bash
NETKEEP_DISPOSABLE_REHEARSAL=yes bash scripts/rehearse-panel-update.sh ./artifacts/v1.0.13
```

O script cria um proprietário fictício, dados criptografados e histórico
Git. Ele verifica a cópia fora dos volumes, consulta a versão, testa o
aviso e a preparação quando necessários e confirma o botão uma única vez.
Após a reinicialização, confere os dados, o snapshot, o updater, as portas
e uma nova consulta. O script remove a cópia e a instalação temporárias ao
terminar. Registre a duração e o resultado separadamente do relatório
prévio. O ensaio de restauração completa continua obrigatório.

## Verificação sem rede no atualizador

O serviço `updater` não tem acesso à rede. A imagem inclui o arquivo público
`docker/updater/trusted_root.json`, entregue pelo [repositório TUF do Sigstore](https://github.com/sigstore/root-signing).
A cópia inicial corresponde ao alvo `trusted_root.json` na versão 14 de
`targets.json`. O SHA-256 está fixado no Dockerfile do atualizador. O Cosign
lê esse arquivo com `--trusted-root` em cada verificação. A identidade do
workflow continua vinculada à tag correspondente e ao emissor do GitHub.

Antes de atualizar a raiz, use `cosign initialize` em um ambiente conectado
e limpo para verificar os metadados TUF atuais. Confira o tamanho e o SHA-256
do alvo nos metadados autenticados, revise mudanças de chaves, atualize o
arquivo junto com o digest e repita o teste abaixo sem cache nem rede.
Uma rotação que exija nova raiz pode requerer atualização manual pelo host.

```bash
docker build -f Dockerfile.updater -t netkeep-updater:test .
bash scripts/test-offline-signature.sh netkeep-updater:test
```

O teste usa o manifesto e o bundle públicos da v1.0.13, preservados byte a
byte em `tests/Fixtures/release/v1.0.13`. Verifica a assinatura original e
a rejeição de uma identidade incorreta e de um manifesto alterado.

A imagem de Cosign 3.1.6-r3 é fixada por digest e verificada com a
[identidade de publicação da Chainguard](https://images.chainguard.dev/directory/image/cosign/provenance).
O Compose v5.8.1 é compilado a partir do módulo Go conferido por checksum,
com `x/net` v0.65.0 e versões compatíveis de `x/crypto`, `x/text`, `x/sys`
e `x/term`. Os checksums adicionais ficam em `docker/updater/compose.sum`.
A revisão do Compose é identificada por `+netkeep.2`. Para alterar essas dependências,
repita a auditoria dos binários e da imagem final nas duas arquiteturas.

## Ensaio de migração

Use um Docker local descartável. Cada diretório de release precisa conter
`compose.yaml`, `update-manifest.json` e `update-manifest.sigstore.json`.
Disponibilize previamente no daemon as imagens fixadas pelos manifestos,
mantendo os digests. O script verifica os artefatos com Cosign offline e não
faz download de imagens. Para ensaiar antes da publicação, use `--local`
como segundo argumento. Nesse modo, somente a origem possui assinatura
verificada. O script exige tags exclusivas de ensaio e confere os IDs gerados
pelo build local. O Compose do ensaio usa os IDs conferidos, sem portas
publicadas e somente com redes internas. A prova de compatibilidade grava
uma organização e um destino de backup desativado com configuração cifrada.
Depois da migração, a versão antiga precisa conseguir ler e alterar os dados
sem perder o mínimo de cópias definido pela versão nova. Mantenha a imagem
do PostgreSQL da nova versão disponível pelo digest indicado no Compose.

```bash
ids="$(mktemp -d)"
docker build --target production --build-arg NETKEEP_VERSION=v1.3.0 \
  --iidfile "$ids/app" -t netkeep-rehearsal-app:local .
docker build -f Dockerfile.oxidized --iidfile "$ids/oxidized" \
  -t netkeep-rehearsal-oxidized:local .
NETKEEP_REHEARSAL_APP_ID="$(cat "$ids/app")" \
NETKEEP_REHEARSAL_OXIDIZED_ID="$(cat "$ids/oxidized")" \
NETKEEP_DISPOSABLE_REHEARSAL=yes bash scripts/rehearse-update.sh ./artifacts/v1.2.0 --local
```

Para verificar duas versões assinadas, passe os dois diretórios de artefatos.

```bash
bash scripts/rehearse-update.sh --check
NETKEEP_DISPOSABLE_REHEARSAL=yes bash scripts/rehearse-update.sh \
  ./artifacts/v1.2.0 ./artifacts/v1.3.0
```

`--check` valida somente o Compose de teste, sem criar contêineres. O ensaio
completo cria uma organização, um destino com configuração cifrada, um site e
um equipamento desabilitado com duas versões de configuração no Git. Aplica
as migrações e interrompe o app de destino. Em seguida, a imagem anterior lê e
grava os dados migrados. A nova imagem precisa reconhecer a gravação e manter
a retenção. A cada fase o ensaio confere os commits, o conteúdo e a integridade
do repositório. Ao terminar, remove o projeto temporário e seus volumes.

O ensaio exclui o updater e o socket Docker do projeto. Para aprovar rollback,
complete a validação com histórico Git representativo, coletas, recuperação
de um backup e troca do updater em uma máquina descartável. Registre também
uma falha de reinício e confirme que o painel exige recuperação.

## Publicação

Antes de criar a tag, revise as alterações, substitua o estado de desenvolvimento
no primeiro título de versão do `CHANGELOG.md` pela data real de publicação
no formato `AAAA-MM-DD` e confira os guias. O preflight exige uma única entrada
datada da versão. Os exemplos de instalação nova pedem a tag publicada e
conferem a assinatura do manifesto antes de usar o Compose. Os guias de atualização e de release mantêm o destino
explícito. O teste local do preflight usa arquivos temporários e preserva o
estado de desenvolvimento da candidata.

O workflow `.github/workflows/release.yml` é acionado por uma tag SemVer anotada.
A verificação de imagens compila e examina o painel, o motor e o atualizador
em runners AMD64 e ARM64. O painel usa a versão da política. A validação
confere a emissão local dos certificados e a assinatura offline em cada
arquitetura. Os artefatos do Trivy incluem o runner no nome.

```bash
git tag -a v1.3.0 -m "NetKeep v1.3.0"
git push origin refs/tags/v1.3.0
```

1. Os [workflows reutilizáveis](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
   de testes e segurança são executados no mesmo commit da tag, sem receber
   credenciais de publicação. Uma falha impede o preflight e os builds.
2. O preflight exige que o commit seja a ponta da `main` remota e que a tag,
   Compose, política, changelog, README e guias estejam alinhados. Confere se
   a release ou alguma tag de imagem imutável já existe.
3. Os builds publicam no GHCR e Docker Hub, com SBOM, provenance e assinatura
   Cosign. O Compose final fixa os digests de painel, updater, motor e PostgreSQL.
4. O workflow gera `update-manifest.json` com a política, o SHA-256 do Compose
   e os quatro digests. Depois de assinar o manifesto com Cosign, confere a
   identidade do workflow, a política e a imagem atribuída a cada serviço,
   inclusive os de recuperação.
5. Para a v1.1.0, confira também as assinaturas do preparador e do manifesto
   preparado e a correspondência do catálogo com os artefatos. Anexe os
   arquivos de preparação, o manifesto público, os bundles Sigstore, o
   Compose e os avisos de terceiros à release.

A tag `latest` serve para descoberta manual. Nenhum servidor é atualizado pela
publicação das imagens.

## Conferência

No checkout da tag, verifique a identidade das três imagens do projeto.

```bash
set -eu
OXIDIZED_VERSION="$(cat docker/oxidized/version.txt)"
for image in netkeep:1.3.0 netkeep-updater:1.3.0 "netkeep-oxidized:${OXIDIZED_VERSION}"; do
  cosign verify \
    --certificate-identity='https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/v1.3.0' \
    --certificate-oidc-issuer='https://token.actions.githubusercontent.com' \
    "docker.io/lrqnet/${image}"
done
```

Se algum registro, assinatura ou publicação falhar após uma publicação parcial,
preserve as tags e imagens. Audite Docker Hub, GHCR e GitHub Release e prepare
a correção na próxima versão patch com uma nova revisão do motor.

## Instalação e atualização

O arquivo da instalação é
[compose.yaml da v1.3.0](https://github.com/lrqnet/NetKeep/releases/download/v1.3.0/compose.yaml).
Siga o [guia de instalação](INSTALL.md) em um servidor novo e o
[guia de atualização](UPGRADE.md) em instalações existentes. Nesse último
caso, valide o backup e a assinatura do manifesto antes de substituir o Compose.
O socket Docker do updater equivale a acesso root no host.

## Cadeia de fornecimento

Os workflows fixam as ações externas por SHA e as imagens-base por digest.
Composer e npm executam auditorias independentes. Falhas de `composer audit`
e `npm audit --audit-level=moderate` bloqueiam a publicação. O Trivy bloqueia
segredos, configurações inseguras de severidade alta ou crítica e
vulnerabilidades altas ou críticas com correção disponível, respeitando as
exceções documentadas. Os relatórios do Trivy ficam disponíveis como artefatos
mesmo quando a análise falha.
