// Achica una imagen en el navegador ANTES de convertirla a base64.
//
// Las imagenes se guardan como data URI dentro del documento de Convex, y
// Convex limita cada documento a 1 MiB. base64 infla ~33%, asi que el techo
// real es ~786 KB de foto. Una foto de celular (2-5 MB) revienta el insert.
// Redimensionando a 800px y calidad 0.8 una foto de 4 MB queda en ~120 KB.

const MAX_DIMENSION = 800;
const JPEG_QUALITY = 0.8;

// Defaults de la subida a file storage (resizeImageToBlob).
//
// Cada foto se descarga en CADA visita al menu, y eso es lo que cuenta el
// "File Serving" del Data Egress de Convex (el limite del plan gratuito).
// 600px alcanza para el modal de detalle (ancho completo en celular 2x); la
// tarjeta del grid se ve a ~170px. En WebP 0.72 pesa ~3x menos que el JPEG
// de 800px a 0.8 que se subia antes.
const BLOB_MAX_DIMENSION = 600;
const BLOB_QUALITY = 0.72;
const BLOB_TYPE = 'image/webp';

// Escala manteniendo proporcion: solo achica, nunca agranda
const calcularMedidas = (ancho, alto, maxLado) => {
  if (ancho <= maxLado && alto <= maxLado) {
    return { ancho, alto };
  }

  const escala = maxLado / Math.max(ancho, alto);
  return {
    ancho: Math.round(ancho * escala),
    alto: Math.round(alto * escala),
  };
};

// Decodifica el archivo y lo dibuja ya escalado en un canvas.
//
// Es el tronco comun de las dos exportaciones: cambia solo como se saca el
// resultado del canvas (data URI o Blob), no como se llega hasta el.
const dibujarEnCanvas = (file, maxDimension) =>
  new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No se recibio ningun archivo'));
      return;
    }

    if (!file.type.startsWith('image/')) {
      reject(new Error('El archivo no es una imagen'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      // Liberamos el blob apenas la imagen quedo decodificada en memoria
      URL.revokeObjectURL(objectUrl);

      const { ancho, alto } = calcularMedidas(
        img.naturalWidth,
        img.naturalHeight,
        maxDimension
      );

      const canvas = document.createElement('canvas');
      canvas.width = ancho;
      canvas.height = alto;

      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, ancho, alto);

      resolve(canvas);
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo leer la imagen'));
    };

    img.src = objectUrl;
  });

export const resizeImage = async (
  file,
  { maxDimension = MAX_DIMENSION, quality = JPEG_QUALITY } = {}
) => {
  const canvas = await dibujarEnCanvas(file, maxDimension);

  // Siempre JPEG: un PNG de foto pesa varias veces mas y aca no
  // necesitamos transparencia
  return canvas.toDataURL('image/jpeg', quality);
};

const canvasABlob = (canvas, type, quality) =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('No se pudo convertir la imagen'));
      },
      type,
      quality
    );
  });

/**
 * Como resizeImage, pero devuelve un Blob (WebP, o JPEG si el navegador no
 * codifica WebP) y con defaults mas chicos: 600px y calidad 0.72.
 *
 * Es lo que necesita la subida a Convex File Storage, que sube el archivo
 * crudo por fetch. Un data URI ahi obligaria a decodificar el base64 a mano
 * y a pagar el 33% de inflado en el traslado, justo lo que file storage
 * viene a evitar.
 */
export const resizeImageToBlob = async (
  file,
  { maxDimension = BLOB_MAX_DIMENSION, quality = BLOB_QUALITY } = {}
) => {
  const canvas = await dibujarEnCanvas(file, maxDimension);

  const blob = await canvasABlob(canvas, BLOB_TYPE, quality);

  // Un navegador que no sabe codificar WebP (Safari, segun la version) no
  // falla: devuelve un PNG sin avisar, que para una foto pesa VARIAS veces mas
  // que el JPEG. Por eso se mira el tipo real y se cae a JPEG.
  if (blob.type === BLOB_TYPE) return blob;

  return canvasABlob(canvas, 'image/jpeg', quality);
};
