/** Logo da BANAH: versão petróleo no tema claro e versão para fundo escuro no tema escuro. */
export function Logo({ altura = 40 }: { altura?: number }) {
  return (
    <a href="/" className="logo" aria-label="Painel BANAH — início">
      <picture>
        <source srcSet="/logo-banah-escuro.png" media="(prefers-color-scheme: dark)" />
        <img src="/logo-banah.png" alt="BANAH" style={{ height: altura, width: "auto" }} />
      </picture>
    </a>
  );
}
