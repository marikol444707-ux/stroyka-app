import { writePrivateJson } from '../app-shell/privateBrowserStorage';

export const createGeoActions = ({
  geoCheckins,
  setGeoCheckins,
  user,
}) => {
  const checkinGeo = () => {
    if (!navigator.geolocation) {
      alert('Геолокация не поддерживается');
      return;
    }
    return new Promise((resolve,reject) => navigator.geolocation.getCurrentPosition(async (pos) => {
      try {
      const checkin = {
        id: Date.now(),
        userId: user.id,
        userName: user.name,
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        time: new Date().toLocaleString('ru-RU'),
        date: new Date().toISOString().split('T')[0],
      };
      const updated = [...geoCheckins, checkin];
      setGeoCheckins(updated);
      writePrivateJson('geoCheckins', updated);
      alert('Отметка сохранена: ' + new Date().toLocaleTimeString('ru-RU'));
      resolve(true);
      } catch (error) { reject(error); }
    }, error => {
      alert(error.code===1?'Разрешите геолокацию в браузере.':error.code===3?'Время ожидания истекло. Повторите попытку.':'Не удалось определить координаты.');
      resolve(false);
    }, {timeout:15000, maximumAge:0}));
  };

  return {
    checkinGeo,
  };
};
