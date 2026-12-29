# Instalação

## Requisitos

- servidor Linux `amd64` ou `arm64`;
- Docker Engine 25 ou superior;
- Docker Compose plugin 2.24 ou superior;
- portas TCP 80 e 443 livres;
- DNS apontado para o servidor caso HTTPS por domínio seja usado;
- armazenamento persistente com espaço compatível com o histórico.

Recomendamos volume ou disco criptografado no host, firewall permitindo o
painel somente das redes administrativas e uma rotina externa de backup.

## Instalar uma versão

Este guia acompanha a v1.2.0. Consulte as
[versões publicadas](https://github.com/lrqnet/NetKeep/releases/latest) e
escolha uma tag estável com as correções necessárias. Para uma instalação
existente, siga o [guia de atualização](UPGRADE.md).

Use Bash com curl, jq, sha256sum e Cosign disponíveis. Informe a tag completa
quando solicitado. O bloco confere a assinatura do manifesto, o SHA-256 do
Compose e a lista de imagens antes de iniciar os serviços. Use um servidor
sem diretório `/opt/netkeep` e sem projeto ou volumes anteriores do `netkeep`.
Execute com uma conta administrativa com acesso ao Docker.

```bash
(
  set -euo pipefail
  read -rp 'TAG (vX.Y.Z): ' tag
  [[ "$tag" =~ ^v[0-9]+[.][0-9]+[.][0-9]+$ ]]
  base="https://github.com/lrqnet/NetKeep/releases/download/$tag"
  stage="$(mktemp -d)"
  trap 'rm -rf -- "$stage"' EXIT
  for file in compose.yaml update-manifest.json update-manifest.sigstore.json; do
    curl -fsSLo "$stage/$file" "$base/$file"
  done
  cosign verify-blob \
    --certificate-identity="https://github.com/lrqnet/NetKeep/.github/workflows/release.yml@refs/tags/$tag" \
    --certificate-oidc-issuer=https://token.actions.githubusercontent.com \
    --bundle "$stage/update-manifest.sigstore.json" "$stage/update-manifest.json"
  digest="sha256:$(sha256sum "$stage/compose.yaml" | cut -d' ' -f1)"
  jq -es --arg v "${tag#v}" --arg d "$digest" 'length == 1 and
    (.[0] | .schema == 1 and .version == $v and .compose_sha256 == $d)' "$stage/update-manifest.json"
  unset NETKEEP_IMAGE NETKEEP_OXIDIZED_IMAGE NETKEEP_UPDATER_IMAGE COMPOSE_FILE COMPOSE_PROFILES
  mkdir -m 0755 /opt/netkeep
  cd /opt/netkeep
  install -m 0644 "$stage/compose.yaml" compose.yaml
  docker compose -f compose.yaml --profile '*' config --images | sort -u > "$stage/images"
  jq -r '.images[]' "$stage/update-manifest.json" | sort -u > "$stage/signed-images"
  diff -u "$stage/signed-images" "$stage/images"
  docker compose -f compose.yaml up -d --wait
  docker compose -f compose.yaml ps
)
```

O primeiro `up`:

1. gera chaves e tokens em `netkeep_secrets`, o token de posse em
   `netkeep_claim` e a credencial administrativa do banco em
   `netkeep_recovery_secrets`;
2. cria um usuário PostgreSQL não privilegiado para a aplicação;
3. inicializa repositórios, executa migrations e materializa configurações;
4. inicia web, worker, scheduler, Oxidized, sandbox e o updater isolado;
5. publica somente 80/443. PostgreSQL e as APIs dos motores não são publicados.

Consulte o token de posse sem procurar dentro do volume e sem expô-lo em logs:

```bash
cd /opt/netkeep && docker compose exec app php artisan netkeep:installation-token
```

Processos PHP iniciados por `docker compose exec app` carregam o ambiente de
runtime diretamente do volume `netkeep_secrets`, que é montado somente para
leitura. O arquivo não é impresso, copiado para o host nem incluído no comando.
Evite `docker compose run app` para consultas administrativas, pois esse formato
também inicia dependências de execução única sem necessidade.

Abra `http://IP-DO-SERVIDOR`, informe esse token e crie o proprietário. O token
é invalidado depois da criação. Uma transação, um bloqueio e um índice parcial
garantem exatamente um proprietário.

No assistente, defina empresa, idioma, fuso, URL HTTPS canônica, logo,
intervalos e retenção. O painel mostra em vermelho o impacto de intervalos
baixos, timeouts altos, retries e concorrência. LibreNMS e NetBox ficam em
**Integrações**; webhook, Telegram e SMTP em **Notificações**; Git, S3 e cópias
locais em **Proteção de dados**.

## HTTPS

Após criar um registro A/AAAA, informe o domínio como URL canônica. Caddy tenta
ACME e mantém uma autoridade interna para IP fixo. Nesse caso, instale a raiz
da autoridade interna nos navegadores administrativos para remover o aviso de
certificado. Links de convite e recuperação usam exclusivamente essa URL,
nunca o cabeçalho `Host`.

Extraia somente o certificado público da autoridade interna:

```bash
docker compose cp app:/data/caddy/pki/authorities/local/root.crt ./netkeep-root-ca.crt
```

Distribua `netkeep-root-ca.crt` apenas aos dispositivos administrativos. O
volume `caddy_data` também contém a chave privada dessa autoridade e deve ser
protegido como segredo; nunca copie nem publique o arquivo `root.key`.

Depois do setup, o modo seguro bloqueia login e passkeys por HTTP/IP. O acesso
por IP mostra somente orientação de recuperação. Liberar login HTTP por IP
exige habilitar um recurso perigoso pelo proprietário e cria uma sessão
separada de cinco minutos. Não exponha diretamente o contêiner `app` atrás de
outro proxy sem preservar as restrições de host e de `/internal`.

## HTTPS para clientes da API

Prefira o domínio canônico, por exemplo `https://netkeep.example.test/api/v1`.
O cliente valida o certificado do domínio normalmente. Para acesso direto, em
**Sistema > Endereços IP da API**, salve até oito endereços IPv4 ou IPv6 que
já apontem para o servidor. O Caddy emite certificados pela CA interna.
Baixe o certificado raiz pelo painel em uma conexão confiável e confira sua
impressão digital com o administrador antes de instalá-lo.

No Debian ou Ubuntu, para confiar na CA em todo o cliente, execute
`sudo install -m 0644 netkeep-root-ca.crt /usr/local/share/ca-certificates/netkeep.crt`
e `sudo update-ca-certificates`. Para limitar a confiança ao comando, use
`curl --cacert netkeep-root-ca.crt https://192.0.2.10/api/v1`. Em IPv6, use
`curl --cacert netkeep-root-ca.crt 'https://[2001:db8::10]/api/v1'`.
A validação TLS independe da existência da rota ou da autenticação.

Clientes sem SNI atrás de NAT podem receber o certificado do IP canônico ou,
quando a URL canônica usa domínio, do primeiro IP cadastrado. Se o nome não
conferir, use o domínio canônico. Nunca desative a verificação TLS.
Mantenha o HTTP por IP desligado. Mesmo com restrição por CIDR, terceiros
na rede podem ler tokens e alterar requisições e respostas.

## Verificações

```bash
docker compose ps
curl -fsS http://127.0.0.1/up
docker compose exec app php artisan about
```

`postgres`, `app`, `worker`, `scheduler`, `oxidized`, `sandbox` e `updater` devem ficar
saudáveis. `init` e `database-init` devem aparecer como `Exited (0)`, pois são
serviços de execução única concluídos com sucesso. Reiniciar a pilha não
regenera segredos existentes. O healthcheck do updater valida a atualização
recente do heartbeat no volume `update_exchange`; um estado unhealthy indica
que o agente não está processando sua fila e deve impedir uma atualização.

Confirme que a conta usada pela aplicação não possui privilégios elevados:

```bash
docker compose exec postgres sh -c \
  'PGPASSWORD="$(cat /run/netkeep-recovery-secrets/postgres_admin_password)" psql -U netkeep_admin -d postgres -c "\du netkeep"'
```

## Volumes

- `postgres_data`: banco;
- `netkeep_secrets`: chaves e tokens internos;
- `netkeep_claim`: token de posse inicial ou de recuperação, invalidado após o
  uso;
- `netkeep_recovery_secrets`: credencial administrativa, acessível somente aos
  serviços de inicialização e recuperação;
- `netkeep_storage`: uploads, logs, sessões e traces diagnósticos já
  criptografados durante a retenção de 24 horas;
- `oxidized_config` e `sandbox_config`: configurações e modelos isolados;
- `oxidized_git`: histórico permanente;
- `sandbox_git`: volume legado declarado e não montado; o Git e os traces em
  plaintext do sandbox atual ficam somente em `tmpfs`;
- `backup_data`: arquivos completos locais;
- `restore_inbox`: uploads e estado transacional de restauração;
- `update_exchange`: pedidos atômicos, heartbeat e estados do updater;
- `caddy_data` e `caddy_config`: certificados e estado do Caddy.

Não remova volumes durante uma atualização.

## Serviços privilegiados e opcionais

O serviço `recovery` só inicia com `--profile recovery` e não recebe o socket
Docker. O `updater` inicia por padrão, não possui rede nem porta e é o único
serviço com o socket Docker. Esse acesso equivale a root no host; o agente só
aceita Compose e manifestos oficiais assinados e nunca recebe comandos HTTP.
