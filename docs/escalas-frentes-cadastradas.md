# Frentes cadastradas pelo Google Sheets

Em **Escalas → Ações → Cadastrar frente**, o administrador pode criar uma frente e
vincular uma aba de escala, ou escolher uma frente cadastrada e vincular outra
cidade ou competência. Abra a aba do mês no Sheets e copie a URL que contém o
seu `gid`. Ela deve estar na planilha regional oficial já usada para aquela cidade.
O importador verifica a competência e lê apenas a aba indicada. Use um título
que não seja reconhecido como uma frente padrão da mesma planilha.

Salvar só grava o vínculo. Para trazer os dados, selecione cidade, frente e mês
em **Escalas** e clique em **Atualizar via API**. Administradores e supervisores
ativos podem sincronizar, respeitando os acessos das escalas. Outros perfis com
acesso podem consultar a escala importada. A ação atualiza somente aquela
competência, sem criar nem escrever em abas do Google Sheets.

Para outro mês, escolha a frente existente e vincule a nova aba da cidade e mês.
A troca de um vínculo existente exige confirmação e não altera o que já foi
importado até a próxima atualização. A aba não pode estar vinculada a outro
recorte. As regras de Controle operacional, a geração de prévias e as frentes
padrão continuam no fluxo anterior; frentes cadastradas usam a edição no
Sheets e a importação via API.

## Estoque de dezembro de 2026

A migração já cadastra **Estoque** com os vínculos de Natal, Fortaleza e Recife.
Não é necessário cadastrar nem renomear essas três abas. Depois de ativar,
escolha a cidade, **Estoque**, **dezembro/2026** e **Atualizar via API**.

## Ativação

1. Aplicar a migração `20261201193329_schedule_custom_front_links.sql` no
   Supabase. Ela cria o cadastro e registra os vínculos; não grava escalas.
2. Publicar a Edge Function `schedule-sync` com os módulos compartilhados desta
   versão. As configurações regionais e as credenciais do Google já usadas na
   sincronização continuam sendo a fonte de acesso.
3. Publicar o painel atualizado. A importação de cada escala é uma ação manual.

Não é necessário alterar as planilhas, publicar versões antigas de escalas ou
reimportar as frentes já existentes.
