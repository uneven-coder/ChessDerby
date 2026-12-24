export const metadata = { title: 'Credits and legal · ChessDerby' };

export default function Credits() {
  return (
    <div className="prose card">
      <h1>Credits and legal</h1>
      <p>ChessDerby is an unofficial, free, non-commercial fan project. It is not affiliated with, endorsed by or connected to Cygames, Inc., Lichess or Chess.com.</p>
      <p>I recomend these backgrounds, if you would like to customise even more: <a href="https://umamusu.wiki/Category:Game_Backgrounds">Umamusume wiki</a>.</p>

      <h2>The characters</h2>
      <p>The characters, names and artwork of Uma Musume Pretty Derby belong to Cygames, Inc. They are shown here as a fan tribute and for no profit. Nothing on this site is sold, and nothing here may be sold.</p>
      <p>Cygames&apos; <a href="https://umamusume.com/fan-createdguide/">fan-created content guidelines</a> apply to anything made with these characters. Please read them before you share anything from this site.</p>

      <h2>Where the pieces come from</h2>
      <ul>
        <li>The 3D character models are the community ports by Coolchou Zhao (<a href="https://www.patreon.com/CoolchouZhao/posts/uma-model-ports-152624713">Patreon post</a>), whose rigs the animations use.</li>
        <li>UmaViewer, for how the models and motions are put together.</li>
        <li>The shaders are based on the work of LooperHonstropy.</li>
        <li>The chess boards are Lichess&apos;s and Chess.com&apos;s own. The extension only draws over their pieces in your browser.</li>
      </ul>

      <h2>Your extension</h2>
      <p>The extension you build is made in your browser and is yours to run on your own computer. It has no accounts and no tracking, and it contacts this site only when you press Update. Please do not redistribute built extensions, or the files inside them.</p>
      <p>This website counts visits and page speed with Vercel&apos;s <a href="https://vercel.com/docs/analytics/privacy-policy">Web Analytics</a> and <a href="https://vercel.com/docs/speed-insights/privacy-policy">Speed Insights</a>. That includes the page the extension loads when you press Update.</p>

      <h2>Takedown</h2>
      <p>If you are a rights holder and want something removed, write to <a href="mailto:cratior@icloud.com">cratior@icloud.com</a> and it will be taken down promptly.</p>
    </div>
  );
}
