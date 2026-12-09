use std::path::{Path, PathBuf};

use tauri::image::Image;
use tauri_plugin_clipboard_manager::ClipboardExt;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DesktopMediaError {
    #[error("path is empty: {name}")]
    EmptyPath { name: &'static str },
    #[error("source is not a regular file: {0}")]
    NotAFile(PathBuf),
    #[error("source file is missing: {0}")]
    MissingSource(PathBuf),
    #[error("refusing to overwrite the source file itself: {0}")]
    SamePath(PathBuf),
    #[error("failed to decode image {path}: {source}")]
    DecodeImage {
        path: PathBuf,
        #[source]
        source: image::ImageError,
    },
    #[error("failed to inspect {path}: {source}")]
    InspectPath {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to copy {from} to {to}: {source}")]
    CopyFile {
        from: PathBuf,
        to: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to write image to clipboard: {0}")]
    Clipboard(String),
}

#[derive(Debug, Clone, Eq, PartialEq)]
pub struct DecodedRgbaImage {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

pub fn decode_image_rgba(source_path: &Path) -> Result<DecodedRgbaImage, DesktopMediaError> {
    require_non_empty_path(source_path, "source_path")?;
    require_regular_file(source_path)?;
    let decoded = image::open(source_path).map_err(|source| DesktopMediaError::DecodeImage {
        path: source_path.to_path_buf(),
        source,
    })?;
    let rgba = decoded.into_rgba8();
    Ok(DecodedRgbaImage {
        width: rgba.width(),
        height: rgba.height(),
        rgba: rgba.into_raw(),
    })
}

pub fn copy_local_file_to_path(
    source_path: &Path,
    destination_path: &Path,
) -> Result<u64, DesktopMediaError> {
    require_non_empty_path(source_path, "source_path")?;
    require_non_empty_path(destination_path, "destination_path")?;
    require_regular_file(source_path)?;
    if paths_refer_to_same_file(source_path, destination_path)? {
        return Err(DesktopMediaError::SamePath(source_path.to_path_buf()));
    }
    std::fs::copy(source_path, destination_path).map_err(|source| DesktopMediaError::CopyFile {
        from: source_path.to_path_buf(),
        to: destination_path.to_path_buf(),
        source,
    })
}

fn require_non_empty_path(path: &Path, name: &'static str) -> Result<(), DesktopMediaError> {
    if path.as_os_str().is_empty() {
        Err(DesktopMediaError::EmptyPath { name })
    } else {
        Ok(())
    }
}

fn require_regular_file(path: &Path) -> Result<(), DesktopMediaError> {
    if path.is_file() {
        return Ok(());
    }
    Err(if path.exists() {
        DesktopMediaError::NotAFile(path.to_path_buf())
    } else {
        DesktopMediaError::MissingSource(path.to_path_buf())
    })
}

fn paths_refer_to_same_file(
    source_path: &Path,
    destination_path: &Path,
) -> Result<bool, DesktopMediaError> {
    let source_canon =
        std::fs::canonicalize(source_path).map_err(|source| DesktopMediaError::InspectPath {
            path: source_path.to_path_buf(),
            source,
        })?;
    if !destination_path.exists() {
        return Ok(false);
    }
    let destination_canon = std::fs::canonicalize(destination_path).map_err(|source| {
        DesktopMediaError::InspectPath {
            path: destination_path.to_path_buf(),
            source,
        }
    })?;
    Ok(source_canon == destination_canon)
}

#[tauri::command]
pub async fn copy_image_file_to_clipboard(
    app: tauri::AppHandle,
    source_path: String,
) -> Result<(), String> {
    let path = PathBuf::from(source_path);
    let decoded = tauri::async_runtime::spawn_blocking(move || decode_image_rgba(&path))
        .await
        .map_err(|error| format!("image decode task failed: {error}"))?
        .map_err(|error| error.to_string())?;
    let image = Image::new(&decoded.rgba, decoded.width, decoded.height);
    app.clipboard()
        .write_image(&image)
        .map_err(|error| DesktopMediaError::Clipboard(error.to_string()).to_string())
}

#[tauri::command]
pub async fn save_local_media_file(
    source_path: String,
    destination_path: String,
) -> Result<(), String> {
    let source = PathBuf::from(source_path);
    let destination = PathBuf::from(destination_path);
    tauri::async_runtime::spawn_blocking(move || copy_local_file_to_path(&source, &destination))
        .await
        .map_err(|error| format!("media save task failed: {error}"))?
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgba};
    use tempfile::tempdir;

    fn write_png(path: &Path, width: u32, height: u32) -> Result<(), Box<dyn std::error::Error>> {
        let image = ImageBuffer::from_pixel(width, height, Rgba([10u8, 20, 30, 255]));
        image.save(path)?;
        Ok(())
    }

    fn write_webp(path: &Path, width: u32, height: u32) -> Result<(), Box<dyn std::error::Error>> {
        let image = ImageBuffer::from_pixel(width, height, Rgba([40u8, 50, 60, 255]));
        image.save_with_format(path, image::ImageFormat::WebP)?;
        Ok(())
    }

    #[test]
    fn decode_image_rgba_reads_png_pixels() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let path = root.path().join("sample.png");
        write_png(&path, 2, 3)?;

        let decoded = decode_image_rgba(&path)?;

        assert_eq!(decoded.width, 2);
        assert_eq!(decoded.height, 3);
        assert_eq!(decoded.rgba.len(), 2 * 3 * 4);
        assert_eq!(&decoded.rgba[0..4], &[10, 20, 30, 255]);
        Ok(())
    }

    #[test]
    fn decode_image_rgba_reads_webp_pixels() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let path = root.path().join("sample.webp");
        write_webp(&path, 1, 1)?;

        let decoded = decode_image_rgba(&path)?;

        assert_eq!(decoded.width, 1);
        assert_eq!(decoded.height, 1);
        assert_eq!(&decoded.rgba, &[40, 50, 60, 255]);
        Ok(())
    }

    #[test]
    fn decode_image_rgba_rejects_missing_file() {
        let path = PathBuf::from("/tmp/collector-missing-image-987.png");
        let error = decode_image_rgba(&path).expect_err("missing file must fail");
        assert!(matches!(error, DesktopMediaError::MissingSource(_)));
    }

    #[test]
    fn copy_local_file_to_path_copies_bytes() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let source = root.path().join("source.bin");
        let destination = root.path().join("dest.bin");
        std::fs::write(&source, b"vault-media")?;

        let bytes = copy_local_file_to_path(&source, &destination)?;

        assert_eq!(bytes, b"vault-media".len() as u64);
        assert_eq!(std::fs::read(&destination)?, b"vault-media");
        Ok(())
    }

    #[test]
    fn copy_local_file_to_path_rejects_same_file() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let source = root.path().join("same.bin");
        std::fs::write(&source, b"x")?;

        let error =
            copy_local_file_to_path(&source, &source).expect_err("same path must be rejected");

        assert!(matches!(error, DesktopMediaError::SamePath(_)));
        Ok(())
    }

    #[test]
    fn copy_local_file_to_path_rejects_empty_paths() {
        let error = copy_local_file_to_path(Path::new(""), Path::new("/tmp/out.bin"))
            .expect_err("empty source must fail");
        assert!(matches!(
            error,
            DesktopMediaError::EmptyPath {
                name: "source_path"
            }
        ));
    }
}
