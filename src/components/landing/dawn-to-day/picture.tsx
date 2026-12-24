import styles from "./dawn-to-day.module.css";

const file = (name: string) => `/landing/dawn-to-day/${name}.webp`;

type PictureProps = {
  name: string;
  alt: string;
  width: number;
  height: number;
  /** A closer cut for narrow screens, where the wide one would be too small to read. */
  phone?: { name: string; width: number; height: number };
  className?: string;
};

export function Picture({ name, alt, width, height, phone, className }: PictureProps) {
  return (
    <picture className={`${styles.picture} ${className ?? ""}`}>
      {phone && (
        <source media="(max-width: 699px)" srcSet={file(phone.name)} width={phone.width} height={phone.height} />
      )}
      <img src={file(name)} alt={alt} width={width} height={height} loading="lazy" decoding="async" />
    </picture>
  );
}
