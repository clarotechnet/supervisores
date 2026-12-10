# Vistoria Supervisores

- **Por competência** mostra um mês. **Histórico** abre nas três competências até o mês mais recente da base, com opções para consultar todos os meses ou escolher um intervalo. O gráfico mensal mostra apenas meses com registros no recorte. O ranking soma ocorrências, não uma taxa de falha.
- Sem ajuste manual, o filtro de supervisor usa primeiro o nome informado no arquivo e, quando vazio, o cadastro atual de técnicos se houver correspondência única na mesma cidade. Assim, um vínculo vindo do cadastro pode refletir a equipe atual, mesmo em um mês antigo. Registros sem vínculo ficam identificados separadamente.
- Administradores podem abrir **Sem supervisor → Atribuir supervisores**, escolher o técnico e a cidade, marcar uma ou mais vistorias do recorte e informar o supervisor. O ajuste manual tem prioridade no painel, permanece nas reimportações e não altera o cadastro geral. No detalhamento, **Editar supervisor** permite corrigir ou remover o vínculo manual, voltando ao arquivo ou ao cadastro quando houver outro vínculo.
- **Exportar PDF** e **Exportar PNG** usam os mesmos filtros, listam todos os técnicos do recorte e os motivos de baixa, mostram o dia de maior volume, incluem o mapa e terminam com o total geral. Não incluem contratos nem observações individuais. O PNG de relatórios muito longos é entregue em um ZIP com páginas numeradas. **Exportar Excel** mantém o detalhamento.
- O mapa localiza pelo centro do bairro, não pelo endereço do atendimento. Registros sem bairro identificado e casos ambíguos continuam nos totais, mas não ganham uma posição inventada no mapa. Use a lista de bairros para conferir também os que ficaram fora da cartografia.
- **Dados da base geral até** mostra a data da vistoria mais recente registrada, não o dia em que o arquivo foi importado. O filtro de cidade também mostra a última data da cidade no período; PDF e PNG indicam a última data dos registros exportados.

## Cartografia

Fortaleza, Natal e Parnamirim reaproveitam os limites municipais e centros de bairro de `src/lib/vt-geography.json`. O complemento `src/lib/vistoria-geography.json` traz os contornos dos bairros das quatro áreas pelo [Censo 2022](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_de_setores_censitarios__divisoes_intramunicipais/censo_2022/bairros/shp/BR/), além dos limites municipais de Mossoró e Recife ([RN](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2024/UFs/RN/) e [PE](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2024/UFs/PE/)). Para regenerar o complemento, coloque `BR_bairros_CD2022.zip`, `RN_Municipios_2024.zip` e `PE_Municipios_2024.zip` na mesma pasta e use (PyShp e Shapely):

```sh
python scripts/build-vt-geography.py <pasta> src/lib/vistoria-geography.json --vistoria-complemento
```

O painel abre em **Mapa de ruas**, com a mesma base do [OpenStreetMap](https://www.openstreetmap.org/copyright) usada no Quark. É possível usar o zoom e arrastar o mapa, ou selecionar **Limites IBGE**. Se a base de ruas não carregar, o painel volta à malha do IBGE sem perder as manchas ou o total. PDF e PNG usam somente a malha local; os pedidos de imagens de ruas no painel não enviam endereços, contratos ou nomes.

## Ativar edição de supervisores

Aplique [`20261210140239_vistoria_supervisor_manual.sql`](../supabase/migrations/20261210140239_vistoria_supervisor_manual.sql) depois da migração que criou Vistoria Supervisores. A migração adiciona o campo separado e a função de gravação; não altera vistorias existentes. Sem ela, a consulta, a importação e os relatórios continuam disponíveis, mas o painel não permite atribuir supervisores manualmente.
