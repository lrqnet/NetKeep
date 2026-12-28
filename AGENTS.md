# Instruções locais do NetKeep

- Quando uma alteração relevante no frontend ou em uma funcionalidade visível afetar a demonstração, revise e atualize também o projeto independente `netkeep-demo`, em `../../netkeep-demo`, na mesma tarefa. Siga as instruções do `AGENTS.md` da demo, registre a versão ou o commit do NetKeep reproduzido e valide as alterações antes de publicá-las.
- A demo é somente leitura e usa dados fictícios; não inclua nela dados, credenciais ou informações reais de usuários ou da infraestrutura.
- Todos os comentários no código devem ser escritos em inglês, de forma profissional, clara e concisa. Evite comentários redundantes ou linguagem promocional.
- Ao terminar de usar containers ou ambientes locais relacionados ao NetKeep, desligue os que não forem mais necessários para economizar recursos do macOS. Preserve os dados e não interrompa ambientes de outros projetos.
- Consulte `../planejamento-local/PENDENCIAS-E-EMAIL.md` ao trabalhar no NetKeep, atualize as validações quando forem concluídas e lembre o usuário das pendências relevantes até a validação.

## Compatibilidade obrigatória entre versões

- Para cada versão, consulte a última release estável oficial no GitHub e registre a origem, o destino e a matriz de versões suportadas. Reconfirme a origem antes da tag. Nunca use `latest` como prova da versão instalada.
- Instale localmente a origem assinada em um projeto Docker descartável, com portas em loopback, volumes exclusivos e dados fictícios. Inclua proprietário, credenciais criptografadas, site, equipamento, configurações e histórico Git. Valide a restauração de uma cópia criptografada independente.
- Antes de publicar, execute a migração para a candidata, o teste de falha e recuperação e os testes do painel. Confira que o proprietário vê a versão correta e o botão **Atualizar agora** habilitado para o caminho suportado. Verifique permissões, reautenticação, confirmação, criação do snapshot e rejeição de assinaturas inválidas antes da troca. Nunca contorne a verificação de assinaturas.
- Ao disponibilizar artefatos assinados, repita o ensaio no NetKeep local com descoberta real e clique pelo painel. Acompanhe a mesma operação até o fim, com limite de tempo e sem reenvio após desconexão. Confirme versão, entrada no painel, saúde dos serviços, substituição do atualizador, portas, volumes, leitura e gravação dos dados e integridade de cada revisão Git. Repita a consulta e verifique que a versão instalada já não é oferecida.
- Registre comandos, versões, tempo, evidências sanitizadas e limitações em `docs/release-validation/`. Vincule o SHA-256 do relatório prévio à política da versão. Falha, travamento, alteração inesperada de dados ou ausência de evidência bloqueiam a liberação do caminho afetado. Mantenha atualização automática e rollback desativados até comprovar a segurança de ambos. Encerre somente o laboratório criado para o ensaio.
- A transição da 1.0.13 para a 1.1.0 exige a preparação única documentada em [docs/UPGRADE.md](docs/UPGRADE.md). Teste o aviso antes da preparação e o botão habilitado depois. Nas próximas versões, exija o fluxo direto pelo painel desde a estável anterior. Se o atualizador instalado for incompatível, forneça e valide uma transição segura antes de liberar o botão.

## Verificação obrigatória em cada atualização

Vale para cada versão do NetKeep e para cada atualização de dependência, imagem ou motor, como Oxidized, oxidized-web, PostgreSQL, PHP, Laravel e Go. Nenhuma instalação em produção pode quebrar ao atualizar.

- Leia as notas de versão e o diff da origem até o destino. Liste o que foi removido, renomeado ou deprecado e o que mudou de comportamento: modelos, hooks, opções de configuração, APIs internas usadas pelo adaptador, codificação e formatos de saída. Registre o impacto e a mitigação em `docs/release-validation/`.
- Garanta a compatibilidade com os dados e configurações das versões anteriores suportadas. Inclua equipamentos, modelos personalizados guiados e em Ruby bruto, configurações geradas do motor e histórico Git. Um item removido no upstream precisa de alias, migração ou aviso antes da troca. Nunca exija nova aprovação ou intervenção manual sem aviso prévio no painel e na documentação.
- Respeite o contrato do atualizador instalado na estável anterior. Hoje ele aceita só os serviços conhecidos do Compose, exige todos os serviços de execução, aceita exatamente quatro imagens e só aceita PostgreSQL 18.7 ou superior em bookworm. Uma mudança fora desse contrato exige transição validada antes de liberar o botão.
- Confira o aviso de atualização pendente a partir de cada origem suportada. O proprietário deve ver a versão de destino correta, o estado do botão **Atualizar agora** coerente com a política, as instruções quando houver etapas no host e o bloqueio para origens não suportadas. Após atualizar, a versão instalada não pode continuar sendo oferecida.
- Teste a migração e a leitura e gravação dos dados pela versão anterior após as migrações. Documente o que deixa de funcionar num retorno manual. Uma regressão sem mitigação bloqueia a publicação.
