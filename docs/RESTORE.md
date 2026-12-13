# Backup e restauração

O formato portátil v2 inclui PostgreSQL, histórico Git, modelos, identidade
visual, manifesto, `APP_KEY` e o segredo das passkeys. A senha do PostgreSQL e
o token interno do Oxidized não são restaurados: o NetKeep gera valores novos
durante a troca.

O conteúdo é produzido como stream e criptografado antes de ser persistido:

- `.nkb`: Argon2id e secretstream XChaCha20-Poly1305, protegido por senha;
- `.age`: criptografia `age`, protegida por uma identidade mantida fora do
  NetKeep.

Não existe dump ou arquivo TAR em texto claro. Os destinos local e S3 usam
arquivo parcial, checksum, UUID e publicação atômica. No Google Drive, o envio
é dividido em partes e o tamanho e SHA-256 retornados pela API são verificados
antes de marcar o backup como concluído. Guarde a senha ou identidade privada
fora da instalação.

## Criar e verificar

Crie um destino local, S3 ou Google Drive em **Proteção de dados** e inicie o backup pelo
painel. Cada destino aceita apenas um job por vez. O painel mostra estado,
tamanho, horário e SHA-256.

Pela CLI, `php artisan netkeep:backup` aguarda a conclusão. Para enfileirar
um trabalho por destino, como faz o agendador, use `php artisan netkeep:backup --queue`.

No modo `.age`, o destinatário deve ser uma chave pública X25519 de 62
caracteres. Se o `age-keygen` oferecer chaves híbridas, use
`age-keygen -pq=false -o age-identity.txt` em uma máquina segura. Nas versões
sem a opção `-pq`, use `age-keygen -o age-identity.txt`. Cadastre somente a
saída de `age-keygen -y age-identity.txt` no NetKeep.

Teste periodicamente a restauração em uma instalação isolada. Um upload
concluído não prova que banco, chaves e histórico podem ser recuperados.

## Ensaio isolado de restauração

Use uma **máquina descartável dedicada**, sem acesso à instalação ativa, a
equipamentos ou a serviços de mensagens. Não execute o ensaio no host de
produção. O processo exige Linux, Python 3, o Docker local em
`/var/run/docker.sock` e duas imagens já disponíveis por digest. Use as
imagens de produção do NetKeep e do PostgreSQL 18 Bookworm da versão em
teste. O executor bloqueia downloads.

Separe uma cópia cifrada de procedência confiável e valide seu SHA-256 antes
do ensaio. Disponibilize somente esse arquivo para leitura pelo UID 20000.
O arquivo de senha ou identidade deve ser privado do operador, com modo
`0600`. O executor transmite esse material por entrada padrão. Não monte
volumes da instalação nem copie seus arquivos de ambiente.

O PostgreSQL temporário roda sem rede externa. O contêiner de teste compartilha
apenas a rede de loopback do PostgreSQL e executa a preparação do backup.
Alguns kernels Linux também criam interfaces de túnel inativas. O ensaio
aceita os túneis padrão conhecidos somente quando desativados e sem endereço.
Outra interface impede o ensaio, mesmo que esteja inativa.

Os dois contêineres têm raiz somente leitura, limite de 4 GiB de memória cada e
3 GiB de armazenamento temporário cada para extração e banco. Reserve memória
suficiente no host, desative swap desprotegida e confira se o backup expandido
e o banco cabem nesses limites. A execução não sobe o painel, os motores nem
os workers. Após a conferência, o executor remove os dois contêineres. Se o
Docker demorar a responder, o executor consulta o nome exato e repete a
remoção uma vez caso o contêiner ainda exista. Uma falha de limpeza reprova
o ensaio. Descarte o ambiente isolado também após uma interrupção do host.

No host isolado, use o par de scripts da versão em teste. No exemplo,
`APP_IMAGE` e `POSTGRES_IMAGE` contêm os nomes completos com
`@sha256` e o digest de cada imagem. Para uma compilação local, o executor
aceita também o ID integral `sha256:` seguido dos 64 dígitos hexadecimais
obtidos pelo build. Um ID local identifica o conteúdo, sem comprovar a
assinatura de uma versão distribuída.

```bash
umask 077
python3 scripts/restore-drill.py \
  --app-image "$APP_IMAGE" --postgres-image "$POSTGRES_IMAGE" \
  --archive /srv/ensaio/backup.nkb \
  --password-file /srv/ensaio/senha > /srv/ensaio/resultado.json
```

Para `.age`, use `--identity /srv/ensaio/identidade` no lugar da opção de
senha e selecione o arquivo cifrado correspondente. A saída contém somente
o resultado, a data UTC, os indicadores de banco e Git, a duração total em
segundos e a idade do dado na conclusão. Esta última é calculada pelo
`created_at` do manifesto. Os indicadores mostram se foi possível comprovar
a consistência do banco restaurado e a integridade do histórico com
`git fsck --full --strict`. Um indicador falso também pode significar que a
verificação não chegou a ser executada. Código de saída 0 indica aprovação.
Falhas geram código diferente de zero e, quando possível, um resumo de falha.
O ensaio cobre a preparação e a leitura dos dados. A troca dos volumes, o
reinício dos serviços e o rollback ainda exigem validação específica.

O agendamento é opcional. Para uma rotina semanal, configure o executor do
ambiente de testes para provisionar uma nova máquina isolada aos domingos,
disponibilizar a cópia mais recente e as imagens verificadas, executar o
comando acima e recolher apenas o resumo, inclusive em caso de falha. Exija
descarte da máquina ao término. Como alternativa, em um host dedicado e já isolado,
configure `APP_IMAGE` e `POSTGRES_IMAGE` no crontab do operador, mantenha a
cópia atualizada em `/srv/ensaio/backup.nkb` e habilite esta linha. O
`flock` impede sobreposição. Recuse o resultado se a data não corresponder
ao ciclo esperado. Nenhuma tarefa é ativada na instalação.

```cron
0 4 * * 0 umask 077 && cd /opt/netkeep && flock -n /srv/ensaio/drill.lock python3 scripts/restore-drill.py --app-image "$APP_IMAGE" --postgres-image "$POSTGRES_IMAGE" --archive /srv/ensaio/backup.nkb --password-file /srv/ensaio/senha > /srv/ensaio/resultado.json
```

Depois de validar a origem do resumo por um canal confiável, um operador pode
importá-lo para **Proteção de dados**. O JSON não contém assinatura. Importe
apenas resultados obtidos diretamente do executor confiável.

```bash
docker compose exec -T app php artisan netkeep:restore-drill-import < resultado.json
```

O comando aceita somente os seis campos previstos e rejeita um resultado
anterior ao último importado. A importação atualiza apenas o resumo privado
da instalação, sem executar a restauração no servidor.

## Google Drive

Cada instalação usa seu próprio cliente OAuth para aplicativo web no Google
Cloud. Habilite a Google Drive API, configure a tela de consentimento e cadastre
a URI de redirecionamento exibida em **Proteção de dados**. Informe o ID e o
segredo do cliente, escolha a proteção do arquivo e autorize a conta Google. O
NetKeep solicita o escopo `drive.file`, para acessar arquivos criados pela
aplicação; o token de renovação e as configurações ficam cifrados no banco.
Os arquivos criptografados são criados na raiz do Drive autorizado.

Aplicativos OAuth externos em modo de teste podem receber tokens de renovação
que expiram em sete dias. Configure a publicação e eventual verificação no
Google Cloud conforme o uso pretendido e monitore falhas de backup. Para
restaurar, baixe o arquivo `.nkb` ou `.age` pelo Google Drive e siga os mesmos
procedimentos de restauração deste documento. A recuperação exige a senha ou
identidade privada escolhida, guardada separadamente.

## Preparar pelo painel

Abra `/restore`:

- um proprietário autenticado precisa ter confirmado a senha nos últimos cinco
  minutos;
- sem autenticação, informe o token local de posse da instalação.

O token pode ser consultado ou rotacionado somente no servidor:

```bash
docker compose exec app php artisan netkeep:installation-token
docker compose exec app php artisan netkeep:installation-token --rotate
```

O upload aceita `.nkb` ou `.age` até 2 GiB. O painel apenas grava uma
solicitação protegida no volume `restore_inbox`; ele não recebe acesso ao
socket Docker nem privilégios de recuperação. Em seguida, execute no servidor
o comando exibido pela interface:

```bash
docker compose --profile recovery run --rm recovery \
  php artisan netkeep:restore prepare \
  --web-request=UUID-DA-SOLICITACAO
```

Depois de uma preparação web válida feita com token de instalação, o token é
invalidado. Toda finalização, inclusive via CLI, também invalida o token. Um
novo token só é criado pelo comando local com `--rotate`.

## Preparar arquivos maiores

Arquivos acima de 2 GiB devem ser copiados diretamente para `restore_inbox`.
Os comandos abaixo não exibem a senha no histórico do shell:

```bash
docker compose --profile recovery run --rm -T recovery \
  sh -c 'umask 077; cat > /var/lib/netkeep/restore-inbox/restore.nkb' \
  < netkeep-backup.v2.nkb

docker compose --profile recovery run --rm -T recovery \
  sh -c 'umask 077; cat > /var/lib/netkeep/restore-inbox/recovery-password' \
  < recovery-password

docker compose --profile recovery run --rm recovery \
  php artisan netkeep:restore prepare \
  /var/lib/netkeep/restore-inbox/restore.nkb \
  --password-file=/var/lib/netkeep/restore-inbox/recovery-password
```

Para `age`, copie a identidade com o mesmo procedimento e troque
`--password-file` por:

```bash
--identity=/var/lib/netkeep/restore-inbox/age-identity.txt
```

`prepare` descriptografa em streaming, limita quantidade de arquivos e tamanho
expandido, rejeita path traversal e links, valida manifesto e hashes e restaura
o dump em um banco temporário. Nenhum dado ativo é alterado nessa etapa.

## Cancelar uma preparação

Conserve o UUID retornado por `prepare`. Enquanto a troca não começou, use
o comando abaixo para remover o banco temporário e os arquivos extraídos.
Ele preserva o backup de entrada. Se o cancelamento for interrompido, repita
o comando com o mesmo UUID.

```bash
docker compose --profile recovery run --rm recovery \
  php artisan netkeep:restore cancel \
  --operation=UUID-DA-OPERACAO \
  --force
```

## Aplicar, validar e finalizar

Mantenha a mesma versão do NetKeep durante a operação e preserve uma cópia
independente dos volumes. Aplique a preparação com o UUID anotado.

```bash
docker compose --profile recovery run --rm recovery \
  php artisan netkeep:restore apply \
  --operation=UUID-DA-OPERACAO \
  --force
```

O serviço grava `.draining` para bloquear novos despachos de coleta. Mantenha
os workers e o agendador ligados enquanto as coletas e tarefas reservadas
terminam. O serviço então grava `.maintenance`, ativa a manutenção e confere
novamente se há tarefas em execução. Em caso de `restore_quiescence_timeout`
após 300 segundos, a operação preserva os dados ativos, libera apenas a
manutenção que ela própria ativou e continua preparada. Verifique as filas
e coletas antes de repetir `apply` ou executar `cancel`. Uma manutenção
manual ou de outro UUID deve ser resolvida por quem a iniciou.

Antes da troca, o serviço preserva banco e diretórios atuais. Em seguida,
substitui banco, Git, modelos, branding e chaves. A troca bloqueia novas conexões nos bancos
envolvidos antes de encerrar sessões residuais e renomeá-los. O banco anterior
permanece indisponível para conexões e somente o banco restaurado, já com o nome
ativo, volta a aceitá-las.

Reinicie os processos para carregarem as chaves restauradas e o token interno
rotacionado:

```bash
docker compose restart app
docker compose ps app
docker compose --profile recovery run --rm recovery \
  php artisan netkeep:restore finalize \
  --operation=UUID-DA-OPERACAO \
  --force
docker compose restart oxidized sandbox
docker compose ps oxidized sandbox
docker compose restart worker backup-worker notification-worker
docker compose restart scheduler
```

Antes de avançar para o próximo comando, aguarde os serviços exibidos por
`docker compose ps` ficarem saudáveis. O `finalize` retira o app do modo de
manutenção antes de reiniciar os motores. Essa ordem garante que eles só
consultem a API interna após o app carregar as chaves restauradas e voltar a
aceitar requisições, e que os workers e o agendador só iniciem quando os motores
estiverem prontos.

`finalize` valida a propriedade única, banco, Git e chaves antes de remover o
estado anterior e invalida o token de posse. Se essa verificação falhar, o
rollback é executado automaticamente. Reinicie novamente os serviços após um
rollback automático. Depois que o estado passa a `finalizing`, a remoção
da cópia anterior pode ter começado. Em caso de interrupção nessa fase,
repita `finalize` com o mesmo UUID. O rollback fica bloqueado a partir daí.

## Rollback manual

Se a troca começou e a limpeza final ainda não foi iniciada, execute o
rollback. Em caso de interrupção, repita o comando com o mesmo UUID.

```bash
docker compose --profile recovery run --rm recovery \
  php artisan netkeep:restore rollback \
  --operation=UUID-DA-OPERACAO \
  --force

docker compose restart app
docker compose ps app
docker compose restart oxidized sandbox
docker compose ps oxidized sandbox
docker compose restart worker backup-worker notification-worker
docker compose restart scheduler
```

Aguarde os serviços indicados por `docker compose ps` ficarem saudáveis antes
de reiniciar o próximo grupo. Em operações novas, o rollback confere o
SHA-256 da árvore Git original antes de descartar os dados substituídos. Se
houver colisão ou divergência, mantenha os volumes, os arquivos
`.netkeep-previous-*` e os bancos intactos para reconciliação manual.
Uma operação legada com marcador `.ready` sem hash pode deixar arquivos
em `.displaced`. Verifique esses arquivos contra uma cópia independente
antes de qualquer remoção.

## Backups legados e S3

Backups anteriores ao formato v2 não são portáteis sem a `APP_KEY` original.
Trate-os como recuperação assistida e nunca substitua a única cópia conhecida.

Para S3, prefira credenciais temporárias e baixe o objeto criptografado
diretamente para `restore_inbox`. Não grave credenciais permanentes no Compose,
no shell ou no repositório.

Git-Crypt pode proteger um espelho Git externo em ambientes avançados, mas não
substitui o backup completo criptografado.

## Retenção mínima por destino

Na proteção de dados, a tentativa mais recente aparece separada do último
arquivo concluído. Compare o SHA-256 exibido com o arquivo cifrado completo
antes de restaurar. Um teste bem-sucedido de envio por si só não comprova a
recuperação dos dados.

O mínimo começa em zero. Nesse valor vale o prazo de retenção geral.
Entre 1 e 100, o serviço conserva ao menos essa quantidade de arquivos
distintos com conclusão, tamanho e SHA-256 registrados, mesmo após o prazo.
Se não houver candidatos suficientes, a limpeza desse destino fica suspensa.
Em disco local, a limpeza recalcula o hash das cópias a preservar. Para
destinos externos, a contagem usa os metadados registrados no envio.
A exclusão manual de objetos no provedor não é detectada por essa contagem.
Confirme a integridade externa com download e ensaio de restauração.
O mínimo pode aumentar o uso de espaço e o custo. A configuração não se aplica
a espelhos Git nem às cópias internas de atualização.
