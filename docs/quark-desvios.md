# Quark · Desvios

Aplique a migração `20261210151510_quark_toa_desvios.sql` no mesmo banco do Quark
antes de publicar a interface. Não há nova Edge Function para publicar. A seção
usa as permissões já existentes do Quark (admin e supervisor ativos).

1. Em **Quark → Desvios → Importar TOA**, selecione a exportação original XLSX ou CSV.
2. Confira o nome do bucket (sugerido quando o arquivo segue `Atividades-BUCKET_DD_MM_AA`).
   Envie um arquivo por bucket. Para corrigir horários, reimporte o dia completo do bucket.
   Uma reimportação idêntica não grava nada; uma correção substitui a janela dos técnicos
   presentes no arquivo, sem remover registros que não vieram nessa nova exportação.
3. Confira as datas no Quark e os filtros de equipe. Em **Buckets**, marque quantos
   desejar para reunir a equipe de um supervisor, mesmo quando ela estiver dividida.
   **Todos os buckets** limpa esse filtro. Quando faltarem batidas, sincronize o período
   com **Atualizar dados**. Não é necessário reimportar TOA para atualizar batidas.
4. Use **Exportar Excel** para levar o resumo e todo o detalhamento filtrado, incluindo
   pendências. Os desvios são também números em minutos para facilitar conferências.

O TOA usa o menor e o maior valor de **Fim** das atividades **concluídas** de cada dia,
inclusive atividades de base se forem concluídas. Outros status não entram. O vínculo usa o
login atribuído ao recurso (não o de quem deu baixa) e matrícula ou nome completo no Quark.
Nomes ambíguos e janelas sem dois horários distintos ficam sem cálculo.

No Quark, entram somente batidas ativas no dia consultado. O cálculo usa minutos locais,
sem intervalo de almoço ou estimativa de horas trabalhadas: início = primeira conclusão
menos primeira batida; fim = última batida menos última conclusão. O total é a soma.
Quando mais de um bucket traz o mesmo técnico no mesmo dia, o painel combina os horários
dos buckets selecionados sem contar o dia duas vezes.

**Técnicos comparados** conta cada técnico uma vez no recorte filtrado, desde que tenha
pelo menos um dia comparado. Os desvios acumulados continuam somando as comparações diárias.

A importação guarda apenas identificação, bucket, data e dois horários; não copia
endereços, atividades, arquivos do TOA nem marcações individuais de ponto.
