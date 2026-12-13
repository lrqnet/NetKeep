# Laboratório de inventário

O laboratório local executa uma instância isolada do NetKeep, NetBox e LibreNMS para validar as integrações de inventário com APIs reais. Ele não compartilha contêineres, redes, volumes ou portas com instalações existentes.

## Iniciar

```bash
scripts/inventory-lab.sh up
```

Use um Docker local com Compose que aceite `!reset` e `!override`. O primeiro uso
cria `.inventory-lab.env` com credenciais do laboratório, permissões restritas
e exclusão pelo Git. O script lê apenas as chaves esperadas como dados.
São aceitos arquivos regulares do usuário com permissão 0600 ou 0400.
Preserve o arquivo enquanto os volumes existirem. Não o copie para outro
ambiente nem o adicione ao Git.

O projeto padrão é `netkeep-inventory-lab`. Para usar outro nome, defina
`NETKEEP_INVENTORY_LAB_PROJECT=netkeep-inventory-lab-<sufixo>` com letras
minúsculas e números. O script verifica se os recursos pertencem ao mesmo
diretório e recusa contêineres, volumes e redes sem essa identificação. Se
houver um laboratório antigo, preserve seus dados e escolha um sufixo novo.
O Compose usa imagens próprias do projeto, ignora o `.env` da aplicação e
exclui o atualizador e o serviço de recuperação. O socket Docker do host
fica fora dos contêineres.

As interfaces ficam disponíveis apenas no loopback:

- NetKeep: `https://127.0.0.1:28543`
- NetBox: `http://127.0.0.1:28181`
- LibreNMS: `http://127.0.0.1:28182`

## Verificação ponta a ponta

```bash
scripts/inventory-lab-verify.sh
```

Com o laboratório já ativo, use `scripts/inventory-lab-verify.sh --skip-start`
para conferir a instância em execução. O verificador adiciona dados fictícios
ao NetBox pela API, cria um registro descartável no banco do LibreNMS e
confirma que o NetKeep consegue ler as duas APIs. A requisição de preparação
usa o loopback dentro do contêiner do NetBox. O token segue pela entrada padrão.
Cada execução usa identificadores novos.

A primeira inicialização do NetBox aplica centenas de migrações. O Docker
concede até 15 minutos de tolerância inicial e libera o serviço assim que
a página de login responde. As verificações posteriores mantêm seus prazos.

## Operação

```bash
scripts/inventory-lab.sh config
scripts/inventory-lab.sh logs
scripts/inventory-lab.sh down
```

`down` interrompe somente os contêineres do laboratório e preserva seus volumes. Não use volumes de instalações NetKeep existentes para testes de integração.

## Sincronização com falhas e carga sintética

A sincronização compara os hashes SHA-256 de cada lote na gravação e na leitura do arquivo temporário. Quando uma página falha ou o conteúdo lido diverge, o lote é descartado. O banco mantém os vínculos, o histórico e a data da sincronização anterior. O teste de consistência simula perda de conexão e truncamento entre dois registros. O de concorrência usa sessões independentes de PostgreSQL para verificar a exclusão entre fontes.

### Falta de espaço no arquivo temporário

No Linux, o teste abaixo direciona somente o arquivo temporário da primeira tentativa para `/dev/full`. Esse dispositivo devolve `ENOSPC` (erro 28) ao receber uma escrita, sem ocupar o espaço do disco. O teste verifica o fechamento do arquivo, a preservação do equipamento, do histórico e da data anterior, e o sucesso de uma nova tentativa com o armazenamento normal.

```bash
APP_ENV=testing DB_URL='' DB_CONNECTION=sqlite DB_DATABASE=:memory: CACHE_STORE=array \
  php vendor/bin/phpunit --fail-on-skipped --filter test_enospc_during_staging \
  tests/Feature/NetKeep/InventoryConsistencyTest.php
```

O teste é pulado se o Linux não oferecer o dispositivo de caracteres `1:7` com acesso de leitura e escrita. A opção `--fail-on-skipped` exige que a verificação aconteça. O cenário cobre a falha de escrita na preparação do inventário. Perda de volume e falha física do banco exigem ensaios separados.

### Carga sintética única

Para medir até 50 mil registros, use o banco PostgreSQL descartável de testes e as variáveis de ambiente da suíte de funcionalidades. O PHPUnit reinicializa o esquema. Mantenha o banco de teste separado dos dados de instalações e do laboratório de APIs.

```bash
NETKEEP_INVENTORY_TEST_ROWS=50000 php vendor/bin/phpunit --filter test_batch_metrics_are_numeric_and_do_not_change_the_sync_result
```

O teste gera páginas de até 200 equipamentos em memória e imprime tempos de busca, aplicação e trava em milissegundos, quantidade de consultas e pico de memória alocado pelo PHP em bytes. Execute o filtro isoladamente para que o pico represente esse processo. As requisições HTTP são simuladas. A medição não inclui a latência de um servidor de inventário.

## P95 de sincronizações repetidas

O ensaio [InventorySyncBenchmark.php](../tests/Feature/NetKeep/InventorySyncBenchmark.php) só roda quando chamado explicitamente com `NETKEEP_INVENTORY_BENCHMARK=1`. Use um banco vazio e descartável em PostgreSQL com `listen_addresses=''` e socket Unix privado. Defina `DB_HOST` com o caminho absoluto do diretório do socket, além de `DB_PORT`, `DB_DATABASE`, `DB_USERNAME` e `DB_PASSWORD` do laboratório. O teste aplica as migrações nesse banco e cada sincronização confirma sua própria transação. Descarte o banco após a medição.

```bash
APP_ENV=testing DB_URL='' DB_CONNECTION=pgsql NETKEEP_INVENTORY_BENCHMARK=1 \
  php vendor/bin/phpunit --no-progress tests/Feature/NetKeep/InventorySyncBenchmark.php
```

O teste importa 201 equipamentos de uma fonte NetBox simulada, com 200 registros na primeira página e um na segunda. Em seguida, repete a sincronização 20 vezes no mesmo processo. Cada grupo de quatro rodadas altera o modelo de hardware de 0, 2, 10 e 20 equipamentos, nessa ordem. As alterações alcançam ambas as páginas. O teste verifica os modelos persistidos, os UUIDs de todos os equipamentos, a ausência de conflitos e o número de páginas em cada rodada.

Cada linha JSON em `stderr` registra uma amostra ou o resumo final. A contagem de consultas cobre o método `sync`, excluindo a preparação e as verificações. O PHP reinicia o contador de pico antes de cada chamada. O campo `peak_php_bytes` mede o total alocado pelo PHP e `extra_used_bytes` mede quanto o pico de memória em uso excedeu a linha de base da rodada. Para cada métrica, o teste ordena as repetições e usa a posição `ceil(percentil × n / 100)`. O P50 corresponde à 10ª posição e o P95 à 19ª, excluindo a carga inicial.

### Medição local de 12 de dezembro de 2026

No Mac ARM64 compartilhado, com PHP 8.4.28 e PostgreSQL 18.7 por socket Unix, a carga inicial ocupou a trava por **3.672 ms**. O P95 das repetições foi **2.102 ms**, 42,8% abaixo da primeira carga. O pico alocado ficou em 59 MiB nas 21 medições. O acréscimo de memória em uso chegou a 3,77 MiB na carga inicial e a 462,76 KiB nas repetições.

| Métrica        | Carga inicial | Mínimo nas repetições |   P50 |   P95 | Máximo |
| -------------- | ------------: | --------------------: | ----: | ----: | -----: |
| Trava (ms)     |         3.672 |                   678 | 1.211 | 2.102 |  2.354 |
| Busca (ms)     |           113 |                     5 |     8 |    12 |     16 |
| Aplicação (ms) |         3.559 |                   670 | 1.204 | 2.094 |  2.345 |
| Consultas      |           808 |                   607 |   609 |   627 |    627 |

Cada célula abaixo traz a duração da trava em milissegundos e a quantidade de consultas, na ordem das execuções.

| Rodadas | 0 alterações | 2 alterações | 10 alterações | 20 alterações |
| ------- | -----------: | -----------: | ------------: | ------------: |
| 1–4     |   2022 / 607 |   2102 / 609 |    1211 / 617 |    1183 / 627 |
| 5–8     |   1594 / 607 |   1442 / 609 |    1201 / 617 |    1234 / 627 |
| 9–12    |   1416 / 607 |   2354 / 609 |    1521 / 617 |    1153 / 627 |
| 13–16   |   1060 / 607 |    927 / 609 |    1602 / 617 |     678 / 627 |
| 17–20   |    965 / 607 |    758 / 608 |     735 / 617 |    2055 / 627 |

A execução usou um único escritor, cache em memória e equipamentos sem etiquetas. As consultas variaram de 607 a 627 e o tempo sob trava variou mesmo entre rodadas com o mesmo número de alterações. A amostra permite acompanhar o custo local do importador. Para dimensionar uma instalação, repita as medições com volume, etiquetas, concorrência e latência de rede representativos. A carga pontual de 50 mil registros não participa destes percentis.
