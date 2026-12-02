import Svg, { Circle, Path, Rect } from 'react-native-svg';

export function VisitArtwork({ success = false }) {
  const accent = success ? '#13854C' : '#0052E0';
  return <Svg width={success ? 174 : 116} height={success ? 147 : 82} viewBox="0 0 174 140" accessible={false}>
    <Circle cx="87" cy="74" r="58" fill={success ? '#E2F8EB' : '#E9F2FF'} />
    <Circle cx="87" cy="74" r="45" fill={success ? '#CEF1DD' : '#DCEBFF'} />
    {success ? <>
      <Circle cx="87" cy="74" r="34" fill="#FFFFFF" />
      <Path d="m70 74 12 12 23-25" fill="none" stroke={accent} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M27 38v12m-6-6h12m111-7 8 9m-5 54h10m-5-5v10m-124 9 9-6" stroke="#59AE90" fill="none" strokeWidth={3} strokeLinecap="round" />
      <Circle cx="124" cy="17" r="3" fill="#0085FF" /><Circle cx="41" cy="20" r="3" fill="#5338E8" />
    </> : <>
      <Rect x="51" y="47" width="72" height="56" rx="11" fill="#fff" stroke={accent} strokeWidth={3} />
      <Path d="M53 62h68M67 40v14m40-14v14M67 76h7m9 0h7m9 0h7M67 89h7m9 0h7" stroke={accent} strokeWidth={4} strokeLinecap="round" />
      <Path d="m130 79 13 8-13 8" fill="none" stroke="#73A8FA" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx="38" cy="99" r="4" fill="#73A8FA" /><Circle cx="130" cy="38" r="4" fill="#73A8FA" />
    </>}
  </Svg>;
}
