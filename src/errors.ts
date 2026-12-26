export function errorMessage(error: unknown, fallback: string) {
  const code = (error as { code?: string } | null)?.code;
  if (code === 'BACKUP_EXISTS') return 'O arquivo já existe. Escolha outro nome ou local.';
  if (code === 'BACKUP_BUSY') return 'Conclua as alterações pendentes e tente novamente.';
  if (code === 'BACKUP_DESTINATION') return 'Não foi possível gravar no local escolhido. Verifique o acesso e o espaço disponível.';
  if (code === 'BACKUP_INVALID') return 'Não foi possível criar ou validar a cópia. Tente novamente.';
  if (code === 'BACKUP_PICKER') return 'Não foi possível abrir o seletor de arquivos. Verifique o ambiente gráfico e tente novamente.';
  if (code === 'BACKUP_RESERVED') return 'Este local é reservado ao banco de dados do aplicativo. Escolha outro nome ou local.';
  if (code === 'REVISION_CONFLICT') return 'O registro foi alterado. Atualize os registros e tente novamente.';
  if (code === 'CHRONOLOGY_CONFLICT') return 'A data e a quilometragem contradizem outros registros.';
  return fallback;
}
