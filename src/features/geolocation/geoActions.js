export const createGeoActions = ({saveCompanyRecord, masterProjectId, user}) => {
  const checkinGeo = () => {
    if (!Number(masterProjectId)) {
      alert('Выберите объект в разделе «Работы» для отметки.');
      return false;
    }
    if (!navigator.geolocation) {
      alert('Геолокация не поддерживается');
      return false;
    }
    return new Promise(resolve => navigator.geolocation.getCurrentPosition(async pos => {
      try {
        const saved=await saveCompanyRecord({kind:'geo',sourceId:Date.now(),userId:user.id,
          projectId:Number(masterProjectId),lat:pos.coords.latitude,lng:pos.coords.longitude});
        if(saved) alert('Отметка сохранена');
        resolve(saved);
      } catch {
        alert('Нет подтверждения отметки. Проверьте журнал.');
        resolve(false);
      }
    }, error=>{
      alert(error.code===1?'Разрешите геолокацию в браузере.':error.code===3?'Время ожидания истекло. Повторите попытку.':'Не удалось определить координаты.');
      resolve(false);
    },{timeout:15000,maximumAge:0}));
  };
  return {checkinGeo};
};
